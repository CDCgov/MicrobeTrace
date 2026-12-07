# Uncertainty and Missingness Layer Epic Plan

## Epic Definition

MicrobeTrace should preserve and communicate the limits of outbreak evidence instead of silently converting partial, ambiguous, or absent data into exact values.

The layer must support:

- uncertain or imprecise dates;
- low-quality or ambiguous sequences;
- approximate, ambiguous, or candidate locations;
- incomplete contact investigations;
- probabilistic or inferred links; and
- explicit missing-data states that remain distinct from confirmed negative findings.

The outcome is an analysis workspace in which users can see what is known, what is uncertain, what has not been investigated, and what was investigated and found to be negative. Those distinctions must survive filtering, visualization, statistics, session restore, and export.

## Product Principles

1. **Never turn absence into evidence.** A blank, `null`, or omitted field is not the same as `No`, `False`, zero, a negative test, or a completed investigation with no finding.
2. **Preserve the source.** Keep the original value and attach normalized meaning beside it. Do not irreversibly rewrite imported data.
3. **Represent uncertainty, do not manufacture certainty.** A date range stays a range, an administrative region stays a region, and a probabilistic link stays probabilistic unless the user explicitly chooses a derived display or analysis rule.
4. **Make analytic consequences visible.** When thresholds, exclusions, or uncertainty rules change membership or a statistic, show the active rule and the affected count.
5. **Use progressive disclosure.** Give every view a quiet, consistent signal for uncertainty, with full provenance and quality details available on demand.
6. **Do not rely on color alone.** Pair color with text, shape, stroke pattern, opacity, or iconography and expose the same meaning to assistive technology.

## Shared Semantic Model

The implementation should separate three concepts that are often conflated:

### Value State

Every uncertainty-aware field can have one of these states:

| State | Meaning | Example display |
| --- | --- | --- |
| `observed` | A value or finding was recorded. It may still be uncertain. | `2026-10-12 to 2026-10-15` |
| `confirmed_negative` | The relevant observation or investigation was completed and the result was negative. | `No contact identified` |
| `unknown` | The value is not known, and the reason is unspecified. | `Unknown` |
| `not_collected` | The field was expected but was not collected. | `Not collected` |
| `not_applicable` | The field does not apply to this record. | `Not applicable` |
| `withheld` | A value exists but is intentionally unavailable, for example because of privacy policy. | `Withheld` |

An empty cell should default to `unknown` unless the import mapping or a declared schema gives it a more specific meaning. A text value such as `No` should only become `confirmed_negative` for a field whose mapping defines `No` as a valid negative finding.

### Uncertainty Description

An observed value may carry an uncertainty description without changing its value state. Supported descriptions should include:

- exact value;
- bounded range;
- known precision, such as year-only, month-only, county-level, or state-level;
- candidate values with weights;
- a probability or confidence score;
- a quality classification and supporting metrics; and
- provenance describing whether a value was reported, measured, derived, imputed, or inferred.

This distinction allows a date range to be `observed`, a low-quality sequence to remain present, and an inferred link to remain inspectable without presenting any of them as exact.

### Workflow Status

Investigation progress should be modeled separately from a field's value state:

- `not_started`;
- `in_progress`;
- `complete`; and
- `reopened`.

For example, an in-progress contact investigation is not a negative result. A complete investigation may produce one or more observed contacts or an explicit confirmed-negative finding.

### Conceptual Data Contract

The exact TypeScript shape should be decided during technical design, but all supported domains should be expressible through a common envelope:

```text
raw value
normalized value
value state
uncertainty kind and parameters
quality metrics or flags
workflow status, when applicable
source and derivation provenance
```

Domain-specific data should remain typed. Avoid a single free-form `confidence` property whose meaning changes between dates, sequences, locations, and links.

## Primary User Experience

### 1. Import and Data Review

After files are parsed, the Files surface should show a compact **Data quality and uncertainty** review before launch. Clean datasets should not require an extra confirmation step; the review expands automatically only when MicrobeTrace finds unresolved mappings, invalid values, or material uncertainty.

```text
Data quality and uncertainty                                  Review
-------------------------------------------------------------------
Dates       842 exact   31 ranges   12 unknown              2 issues
Sequences   801 pass    67 warning  17 fail/not assessed    5 issues
Locations   690 point   143 region  52 missing              1 issue
Contacts    510 complete 201 in progress 174 not started    0 issues
Links       1,205 observed 316 inferred                     0 issues
```

The expanded review should let users:

- map source columns to value, status, lower/upper bound, precision, probability, and provenance roles;
- declare source tokens such as blank, `UNK`, `N/A`, and `Not collected` without globally treating them as equivalent;
- preview how representative rows will be normalized;
- see blocking errors separately from warnings;
- accept suggested mappings, edit them, or keep fields as ordinary metadata; and
- save the mapping in the session so reload and export are reproducible.

MicrobeTrace should never infer `confirmed_negative` from a blank token.

### 2. Persistent Layer Summary

Once a dataset is launched, a shared toolbar entry should summarize the current evidence state:

```text
[Uncertainty & missingness: 143 records] [Settings]
```

Opening it reveals controls shared by all applicable views:

- include or exclude records by value state;
- show or hide uncertain visual encodings;
- set a minimum link probability for visibility;
- choose whether failed sequence-quality records participate in supported calculations;
- inspect counts affected by each rule; and
- reset to the dataset defaults.

The summary should remain visible whenever a rule excludes data. View-local settings may refine presentation, but they must not silently contradict shared membership rules.

### 3. Consistent Legend and Detail Panel

Each applicable view should use the same terms and visual grammar:

- solid mark or line: observed/exact;
- patterned or dashed outline: uncertain, approximate, or inferred;
- warning triangle: quality warning or failed validation;
- hollow mark: known only at a broader precision;
- explicit status text for `Unknown`, `Not collected`, `Withheld`, and `Confirmed negative`.

Selecting a node, link, row, date mark, sequence, or map feature should expose a common **Evidence details** panel:

```text
Exposure date
Observed: Oct 12-15, 2026
Precision: bounded range
Source: case interview
Recorded: Oct 18, 2026

Contact finding
Status: investigation in progress
Finding: unknown (not yet determined)
```

The panel should show the normalized interpretation, the original source value, provenance, active analysis treatment, and any validation warning.

## Domain UX and Functionality

### Uncertain Dates

Support exact timestamps, exact dates, bounded intervals, and known precision such as month-only or year-only.

UI behavior:

- Epi Curve renders an uncertain date as a range band or patterned contribution instead of silently assigning the midpoint.
- Gantt renders lower and upper bounds directly and labels imprecise endpoints.
- Timeline filtering includes a record when its possible interval overlaps the selected window by default.
- Table shows a human-readable range plus separate status and precision fields.
- Tooltips state the active counting or overlap rule.

Functional behavior:

- store lower and upper bounds plus precision and original value;
- validate reversed or impossible ranges;
- expose explicit analysis policies such as overlap, earliest possible, latest possible, or exclude uncertain dates;
- default to overlap for membership and range rendering for presentation; and
- label any optional bin allocation method in charts and exports.

### Low-Quality and Ambiguous Sequences

Sequence presence and sequence quality must remain separate. A sequence can be present and fail a quality rule; a missing sequence has no bases to assess.

UI behavior:

- extend the existing Sequence Audit with per-sequence status, sortable metrics, and reason codes;
- show `Pass`, `Warning`, `Fail`, or `Not assessed` badges in Files, Table, Alignment, and Phylogenetic Tree details;
- render ambiguous bases in Alignment using the existing ambiguity styling plus an accessible textual description;
- warn before distance or tree calculations omit failed records; and
- show the included/excluded sequence counts next to results.

Functional behavior:

- preserve IUPAC ambiguity codes and the original sequence;
- calculate configurable metrics such as sequence length, gap fraction, ambiguous-base fraction, missing-base count, and coverage when reference metadata permits it;
- record the active ambiguity strategy and quality thresholds with derived distances;
- never convert a quality failure into a missing sequence; and
- require an explicit rule before excluding low-quality sequences from calculations.

### Ambiguous Locations

Support exact points, approximate points with an accuracy radius, administrative regions, derived centroids, candidate locations, and missing/withheld locations.

UI behavior:

- Map renders exact points normally, approximate points with an uncertainty halo, and administrative precision as a boundary or clearly labeled region representation;
- derived centroids use a distinct hollow marker and identify the source boundary in the tooltip;
- candidate locations may display weighted alternatives when the number of candidates is small;
- Table exposes resolution, derivation, and location status; and
- hidden or missing coordinates remain in non-geographic views rather than disappearing from the dataset.

Functional behavior:

- store location precision and derivation separately from coordinates;
- avoid treating display jitter as geographic uncertainty;
- prevent aggregate maps from implying point accuracy when the source is county-, state-, or country-level;
- support candidates and weights without overwriting the raw source location; and
- clearly distinguish `withheld` from `unknown` in details and exports.

### Incomplete Contact Investigations

Contact investigation progress should be visible without turning unfinished work into a negative edge.

UI behavior:

- node details show investigation status and last-updated provenance;
- Table and Aggregate can group by `Not started`, `In progress`, `Complete with finding`, and `Complete with no finding`;
- the network may add a subtle node badge or outline for incomplete investigations;
- quality summaries use explicit denominators, for example `42 of 70 completed investigations identified a contact`; and
- filters can include investigation status without changing the underlying records.

Functional behavior:

- keep workflow status independent from link evidence;
- allow a completed investigation to record a confirmed negative finding;
- do not generate negative edges for every unlinked pair;
- preserve explicitly investigated pair outcomes when provided; and
- show coverage of the investigation process alongside conclusions drawn from contact links.

### Probabilistic Links

Support reported/observed, derived, and inferred relationships with probability, method, and provenance.

UI behavior:

- 2D Network and Map use solid lines for observed links and dashed lines for inferred links;
- probability may control opacity or width only when the legend states that encoding;
- a shared minimum-probability slider updates visible links, affected nodes, clusters, and statistics together;
- link details show probability, method, evidence type, source, and threshold status; and
- the active threshold appears in statistics and exported figures.

Functional behavior:

- validate probabilities on a zero-to-one scale and retain the raw score when normalization is needed;
- treat a probability threshold as a reversible visibility/analysis rule, not deletion;
- record which algorithm or source produced each probability;
- keep missing probability distinct from probability zero;
- keep an explicit confirmed-negative pair outcome distinct from an absent edge; and
- provide statistics for all eligible links and threshold-visible links when the distinction matters.

## Cross-View Behavior

| Surface | Required behavior |
| --- | --- |
| Files | Map semantics, preview normalization, summarize quality, and surface blocking issues. |
| 2D Network | Encode link evidence and node investigation/quality state; apply shared membership rules. |
| Map | Render spatial precision honestly and retain non-geocoded records in summaries. |
| Table | Provide explicit status, uncertainty, quality, and provenance columns with distinct filters. |
| Epi Curve / Timeline / Gantt | Render ranges and precision; expose the active interval membership/counting policy. |
| Alignment / Phylogenetic Tree / Heatmap | Preserve ambiguity and quality state; disclose exclusions from calculations. |
| Aggregate / Crosstab / Bubble / Sankey / Waterfall | Preserve status categories and show denominators rather than silently dropping missing records. |
| Network Statistics | State the eligible population, exclusions, probability threshold, and investigation coverage. |
| Dashboard | Share one layer state across panes and keep legends/affected counts synchronized. |
| Session restore | Restore mappings, thresholds, display preferences, provenance, and derived-data policies. |
| Export | Preserve normalized state and raw values; include legends, thresholds, and exclusion metadata. |

## Filtering and Analysis Rules

Uncertainty rules should become part of shared data selection, ahead of view-specific rendering:

```text
original imported records
  -> semantic normalization (non-destructive)
  -> uncertainty/missingness eligibility rules
  -> existing subset, threshold, cluster, and timeline rules
  -> view projection
  -> export of full data or visible analysis state
```

The UI must show which stage removed a record. A record excluded for sequence quality should not be reported as removed by a link threshold, and a record without a mappable location should not disappear from global node totals.

All summaries should define their denominator. At minimum, surfaces must be able to distinguish:

- all imported records;
- records eligible for the current analysis;
- records visible after current filters; and
- records with a known value for the summarized field.

## Import, Export, and Interoperability

The first release should support uncertainty metadata through mapped companion columns in CSV/XLSX and through MicrobeTrace sessions. A source file may remain usable without those columns.

Recommended companion roles include:

- `<field>_status`;
- `<field>_lower` and `<field>_upper`;
- `<field>_precision`;
- `<field>_probability`;
- `<field>_quality` or domain metrics; and
- `<field>_source` / `<field>_method`.

These are mapping conventions, not mandatory literal header names.

Exports should offer:

- **Original values**, unchanged from the imported source where possible;
- **Normalized values and evidence metadata** for downstream analysis; and
- **Visible analysis state**, including active thresholds and exclusion rules.

Image and report-style exports should include the relevant legend and a short methodology note. Machine-readable exports should not encode `confirmed_negative` as an empty cell.

## First Release Scope

The first release should deliver a thin end-to-end path rather than isolated controls in every view:

1. shared value-state, provenance, quality, and uncertainty models;
2. import mapping and a data-quality summary on Files;
3. Table columns and filters that prove missing versus confirmed-negative semantics;
4. uncertain date ranges in Epi Curve/Timeline;
5. sequence quality status in Sequence Audit and Alignment;
6. exact versus approximate/region locations on Map;
7. observed versus probabilistic links in 2D Network with one shared probability threshold;
8. contact-investigation status in node details and summary counts;
9. session round trip and machine-readable export; and
10. shared affected-count and methodology text in Network Statistics.

## Later Enhancements

- schema profiles that can be reused across organizations or recurring imports;
- richer candidate-value distributions and probabilistic date binning;
- sensitivity comparison between two uncertainty policies or probability thresholds;
- automated quality recommendations based on organism or assay profiles;
- privacy-aware location generalization workflows;
- standards-specific import/export adapters; and
- batch remediation or annotation of flagged records.

## Out of Scope

- inventing missing values or automatically imputing source data;
- a new epidemiologic inference or Bayesian modeling engine;
- claiming causal transmission from a probabilistic link;
- replacing laboratory sequence QC pipelines;
- replacing case/contact investigation systems of record;
- generating all possible negative node pairs; and
- mobile-specific redesign of MicrobeTrace's dense analysis surfaces.

## Delivery Slices

### Slice 0: Semantic Contract and Fixtures

- define typed states and domain metadata;
- establish token-mapping rules and migration behavior;
- create small fixtures covering every state and domain; and
- define expected denominators and visibility rules.

### Slice 1: Import Review, Table, Session, and Export

- add mapping and normalization preview;
- add shared status display/filter components;
- persist the normalized layer and its configuration; and
- prove a lossless session/export round trip.

### Slice 2: Dates and Investigation Completeness

- support date bounds and precision in temporal views;
- support investigation workflow status and negative findings; and
- add coverage-aware summary metrics.

### Slice 3: Sequence and Location Quality

- extend Sequence Audit and expose calculation exclusions;
- add location precision and derivation to Map; and
- synchronize quality details with Table and selection panels.

### Slice 4: Probabilistic Network Analysis

- add evidence type, probability, and provenance to links;
- add shared threshold behavior across 2D Network, Map, clusters, and statistics; and
- label downstream statistics and exports with the active evidence policy.

### Slice 5: Remaining Views and Dashboard Hardening

- apply consistent categories and denominators to derived views;
- synchronize legends and controls across Dashboard panes; and
- complete accessibility, performance, and regression coverage.

## Acceptance Criteria

The epic is ready when:

- a blank value, an unknown value, a not-collected value, and a confirmed negative finding import as distinct states;
- the original source value remains available after normalization, session save/reopen, and export;
- date ranges render and filter without an undocumented midpoint conversion;
- low-quality sequences remain distinguishable from missing sequences, and any calculation exclusion is explicit;
- approximate or region-level locations are not rendered as unexplained exact points;
- an incomplete contact investigation is never reported as `No contact identified`;
- probabilistic links retain score, method, and provenance, and a threshold change updates all dependent surfaces coherently;
- Table, details, summaries, and visual legends use the same status vocabulary;
- Network Statistics and derived summaries expose their denominator and relevant exclusion counts;
- shared uncertainty controls restore deterministically with a saved session;
- machine-readable exports retain state and uncertainty metadata, while image exports retain the relevant legend and methodology note;
- keyboard and screen-reader users can identify every state without relying on color; and
- automated tests cover import mapping, invalid input, filtering, cross-view propagation, session round trip, and export semantics.

## Regression and Test Strategy

Unit coverage should target normalization, token mapping, range validation, probability validation, denominator calculation, visibility selectors, and migration of sessions without uncertainty metadata.

Cypress journeys should cover:

- importing a mixed-state fixture and reviewing the quality summary;
- filtering `Unknown` separately from `Confirmed negative` in Table;
- moving a temporal window across an uncertain date range;
- changing a probability threshold and checking 2D Network, Map, Table, and Statistics counts;
- excluding and restoring low-quality sequences;
- saving and reopening the full layer configuration; and
- exporting both original and normalized values.

Visual checks should cover dashed inferred links, date ranges, map uncertainty treatments, quality badges, legends, and high-density states. Accessibility checks should verify labels, focus order, status announcements, pattern/color independence, and tooltip-equivalent details.

## Risks and Safeguards

### Users may mistake a visual encoding for certainty

Safeguard: use a shared legend, explicit detail text, and export methodology notes. Do not encode probability with an unlabeled visual channel.

### Different views may apply different eligibility rules

Safeguard: centralize normalization and selection, then make views consume shared selectors plus their documented view projection.

### Missing categories may overwhelm existing controls

Safeguard: show a compact summary by default, expand only material issues, and reuse the same vocabulary and components.

### Legacy files and sessions do not contain the new metadata

Safeguard: treat legacy populated values as observed, legacy blanks as unknown, and preserve existing behavior until the user opts into stricter domain rules. Record migration version in the session.

### Thresholds may change scientific conclusions

Safeguard: display the active thresholds beside affected results, persist them, include them in exports, and make reset/review easy.

### Explicit negative pairs could create unbounded data growth

Safeguard: store only provided or explicitly investigated pair outcomes. Never synthesize the complement of the positive-link graph.

## Implementation Direction

The current application stores nodes, links, fields, filters, style widgets, and session state in the shared `CommonService`, while individual views often interpret raw values directly. This epic should introduce a typed uncertainty/missingness model and shared normalization/selectors under `contactTraceCommonServices` rather than adding view-specific sentinel handling.

The Files component is the right entry point for mapping and review, building on its file-role mapping and Sequence Audit. Existing shared session state should hold the layer configuration and normalized metadata so Dashboard panes and restored sessions receive the same rules. Each visualization should then adopt the shared selectors incrementally, with Table and Network Statistics serving as the first semantic reference surfaces.

Derived results such as genetic distances, clusters, and threshold-visible links should record the policy inputs that produced them. This prevents a restored or exported result from becoming detached from its ambiguity, quality, or probability settings.

## Open Product Decisions

- Which status vocabulary must interoperate with existing CDC or partner schemas in the first release?
- Should import mappings be saved only in a session, or also as reusable local profiles?
- Which uncertain-date counting policies are required beyond overlap membership and range display?
- Which sequence-quality metrics can MicrobeTrace calculate reliably without assay-specific metadata?
- Which map representation should be the default for administrative-region precision: boundary fill, centroid plus hollow marker, or both?
- Should confirmed-negative pair outcomes appear only in Table/details, or optionally as a separate negative-evidence overlay?
- Which derived views should support probability-weighted calculations versus thresholded membership only?
- What warning threshold makes the persistent layer summary visible without creating alert fatigue?

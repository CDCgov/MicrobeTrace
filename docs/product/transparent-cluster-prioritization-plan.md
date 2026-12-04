# Transparent Cluster Prioritization Epic Plan

## Executive Recommendation

MicrobeTrace should add a **Cluster Priorities** analysis surface that ranks clusters for human review using a locally configurable, fully inspectable score. The score should help public-health teams decide where to review information and coordinate services; it must not claim causal transmission, predict individual behavior, or identify a person as a source, index case, bridge person, or superspreader.

The first release should:

- rank current clusters, not people;
- support recent growth, recency, geographic spread, cluster-level bridging, and investigation completeness;
- use fixed, visible scoring rules and weights rather than opaque models or dataset-relative percentiles;
- show the raw observation, denominator, coverage, transformation, weight, and point contribution for every measure;
- treat missing evidence as unavailable rather than as zero;
- leave clusters unranked when too little configured evidence is available;
- keep the computed score separate from analyst workflow decisions and notes;
- recompute when the active graph or configuration changes;
- persist the configuration and methodology with the session; and
- export cluster-level results and the complete scoring recipe without exporting member identifiers by default.

This is a decision-support feature. A high rank means only that a cluster matches the active review profile more strongly than other eligible clusters. It does not establish transmission direction, fault, dangerousness, or the appropriate response.

## Product Principles

1. **Prioritize clusters, never people.** No person-level priority score, rank, badge, tooltip, or export should be created.
2. **Explain every point.** A user must be able to reconstruct a score from the displayed raw values, rules, and weights.
3. **Separate evidence from decisions.** Computed rank, analyst review status, and response decisions are distinct fields. A manual decision never rewrites the computed score.
4. **Do not turn missingness into reassurance.** Missing or unmapped data is unavailable, not zero risk and not a confirmed negative finding.
5. **Use reproducible reference points.** The as-of date, graph scope, cluster definition, field mappings, thresholds, and configuration version travel with every result.
6. **Prefer stable rules over cohort-relative rules.** Fixed piecewise-linear thresholds make a cluster's score stable when unrelated clusters enter or leave the dataset.
7. **Keep membership and prioritization separate.** Scoring must not change cluster membership, link visibility, or source data.
8. **Use non-stigmatizing language.** Say “priority for review,” “recent additions,” “cross-group connectivity,” and “investigation gap.” Do not say “dangerous cluster,” “source,” “infector,” “super-spreader,” or equivalent labels.
9. **Support local governance.** MicrobeTrace should provide a transparent example profile, not claim that one universal set of weights is scientifically or operationally correct.
10. **Make limitations visible at the point of use.** The UI and exports should state that molecular similarity and network structure do not prove direct transmission or direction.

## What Is Being Ranked

### Default analysis scope

The default scope should be the **active non-timeline graph**:

```text
imported nodes and links
  -> semantic normalization
  -> active subset, link-origin, distance-threshold, and nearest-neighbor rules
  -> connected components under the active cluster definition
  -> minimum eligible cluster size
  -> cluster-priority measures
```

This matches the shared membership behavior centered in `CommonService.updateNetworkVisuals()`, `tagClusters()`, and `buildVisibleClusterSummary()`. The Timeline brush should not silently change a priority list. If a later release supports time-window-specific prioritization, it should be an explicit scope mode with a visible badge.

The scope banner should always state the inputs that define the clusters, for example:

```text
43 clusters · TN93 <= 0.015 · nearest-neighbor links included
Subset: State = Maryland · minimum cluster size: 2 · Timeline ignored
As of: 2026-11-18 (latest valid event date)
```

Table-local filters and visual styling do not change the score. Shared graph filters do.

### Cluster identity

The current numeric cluster ID is array-position based and may change after reclustering. It is suitable as a display label for one calculation but not as a durable audit key.

Each calculation should therefore create:

- a run-scoped display label such as `Cluster 7`;
- an internal membership fingerprint derived deterministically from sorted member IDs and the cluster-definition fingerprint;
- the cluster-definition fingerprint, including link metric, threshold, origin rules, nearest-neighbor rule, subset rule, and minimum size; and
- a calculation/input fingerprint used to reject stale worker responses and validate restored results.

The membership fingerprint should not be shown or exported by default because hashes of sensitive identifiers can still create linkage risk. Longitudinal cluster lineage based on member overlap is a later feature and should not be implied by a current cluster number.

## Scoring Contract

### Composite formula

Every enabled measure returns a raw value, data coverage, a normalized signal from 0 to 1, and an availability state. For cluster `c`:

```text
available weight(c) = sum of weights for measures available for c
configured weight   = sum of weights for all enabled measures

evidence coverage(c) = available weight(c) / configured weight

priority score(c) =
  100 * sum(weight[m] * signal[c,m] for available measures)
      / available weight(c)
```

The point contribution displayed for a measure is:

```text
100 * weight[m] * signal[c,m] / available weight(c)
```

Weights may be entered as percentages or simple numbers; the app normalizes them. Multiplying every weight by the same constant must not change a score.

### Evidence floor and missingness

The example profile should require at least 70% of configured weight to be available. A jurisdiction may change that threshold.

- At or above the evidence floor, MicrobeTrace computes a score from available measures and shows the evidence-coverage percentage.
- Below the floor, the cluster appears in an **Insufficient data—unranked** section with the exact missing requirements.
- An unavailable measure is never assigned a signal of zero, one, or a neutral midpoint.
- Coverage warnings never create an undisclosed penalty. If a data-quality factor should affect priority, it must be an enabled, named measure with its own rule.

This avoids both false reassurance from missing data and hidden model behavior. Users can still inspect unranked clusters and sort them by missing field or cluster size.

### Normalization

The first release should use visible piecewise-linear transforms with configured low and high anchors:

```text
higher-is-more signal = clamp((value - low) / (high - low), 0, 1)
lower-is-more signal  = 1 - clamp((value - low) / (high - low), 0, 1)
```

The settings UI should describe anchors in domain units, such as `0 points at 0 additions; 100 points at 10 or more additions`. Do not use min-max scaling or percentiles over the currently loaded clusters in the first release: those approaches make scores change when the comparison cohort changes and are harder to audit.

Configuration validation must reject equal or reversed anchors, negative weights, invalid dates, and unsupported mappings.

### Deterministic ranking

Rank scored clusters by:

1. priority score, descending;
2. evidence coverage, descending;
3. raw recent-growth value, descending when growth is enabled and available; and
4. internal membership fingerprint, ascending for deterministic output.

Scores equal at the displayed precision receive the same displayed rank. The next rank uses standard competition ranking. The detail view should expose the unrounded score used for ordering.

## Measures

All defaults below are examples requiring local confirmation. The product should not present them as CDC policy or a universal epidemiologic standard.

| Measure | First-release raw observation | Default scoring direction | Required configuration | Explanation shown to the user |
| --- | --- | --- | --- | --- |
| Recent growth | Unique cluster members whose configured event date is inside the recent window | More recent additions = more points | Event-date field, window length, low/high anchors | `8 of 19 members have an event date in the last 90 days; 8 on a 0–10 scale = 80/100; 30% normalized weight = 24.0 points.` |
| Recency | Days between the common as-of date and the cluster's latest valid event date | Fewer days = more points | Event-date field, recent/stale anchors | `Latest event was 12 days before 2026-11-18; 0 days = 100 and 180 days = 0; signal = 93.3/100.` |
| Geographic spread | Distinct normalized jurisdictions represented among members with known geography | More jurisdictions = more points | Approved geography field and level, low/high anchors, minimum coverage | `4 counties among 17 of 19 members with known county; 4 on a 1–5 scale = 75/100.` |
| Bridging | Fraction of eligible within-cluster links whose endpoints belong to different values of an approved grouping field | More cross-group connectivity = more points | Grouping field, minimum eligible links, low/high anchors | `7 of 20 eligible links connect different service regions = 35%; 35% on a 0–50% scale = 70/100.` |
| Investigation completeness | Completed investigations divided by eligible cluster members; scoring uses the complementary investigation gap | Less complete = more review-priority points | Status field and explicit status mapping | `8 of 20 investigations are complete = 40% complete; investigation gap = 60/100; 15% normalized weight = 9.0 points.` |

### Recent growth

For the first release, “growth” should mean **recent member additions according to a configured event-date field**, not a claim that transmission occurred on that date.

The engine should calculate:

- `recentCount`: unique members with a valid date in `(asOf - window, asOf]`;
- `previousCount`: unique members in the immediately preceding equal-length window, shown for context;
- `recentShare`: `recentCount / clusterMemberCount`; and
- date coverage: members with a valid mapped date divided by cluster members.

The default score input is `recentCount`. A profile may instead choose `recentShare` when comparing very different cluster sizes. A later release may add a clearly named acceleration rule such as `max(0, recentCount - previousCount)`, but it should not be combined into the initial score invisibly.

Duplicate rows for the same member count once. Dates after the as-of date are excluded and flagged. Uncertain date ranges should follow the shared uncertainty policy; until that exists end to end, the measure should accept exact mapped dates only and report excluded uncertain dates.

### Recency

Recency uses the same configured event-date field and the same common as-of date as recent growth. The default as-of policy should be **latest valid event date in the eligible dataset**, not the computer's current date, so archived and demonstration datasets remain reproducible. Users can switch to a fixed date.

If a cluster has no valid eligible date, recency is unavailable. It is not “old.”

### Geographic spread

The first release should count normalized categorical jurisdictions such as county, health district, or state. It should not derive distance from centroids or treat missing coordinates as a single location.

The detail view must show both distinct-jurisdiction count and geographic-data coverage. Suppressed, withheld, unknown, and not-collected locations remain distinct where the uncertainty layer provides those states. A field with coverage below its configured minimum makes the measure unavailable.

Coordinate dispersion, administrative-boundary intersection, and multijurisdiction coordination flags can be later measures after privacy and precision rules are defined.

### Bridging

“Bridging” is easy to misinterpret at the person level. The first release should therefore implement only **cluster-level cross-group connectivity**:

```text
cross-group link fraction =
  links whose two endpoints have different mapped group values
  / links whose two endpoints both have a mapped group value
```

Good first-release grouping fields are operational categories such as jurisdiction, service region, facility network, or another locally approved field. MicrobeTrace should not automatically suggest protected demographic characteristics as scoring inputs.

The score explanation shows aggregate link counts and group coverage, never the identity, degree, or betweenness of an endpoint. Person-level centrality from Network Statistics must not feed this measure. Topological bridge-node, articulation-point, “source,” and “superspreader” rankings are explicitly out of scope.

If the configured group field is missing, coverage is below its minimum, or eligible links are below the configured minimum, the measure is unavailable. The UI label should read **Bridging (cross-group links)** and its help text should state the exact definition.

### Investigation completeness

The configuration maps source values to `not_started`, `in_progress`, `complete`, `reopened`, and `unknown/not_collected`. This should align with the shared uncertainty and missingness model rather than using truthy strings.

```text
completeness = completed eligible investigations / eligible members
investigation gap = 1 - completeness
```

The score uses investigation gap because an incomplete investigation can signal a need for review. The UI always leads with the more familiar raw value—`40% complete`—then states that the contribution uses the `60% investigation gap`. Unknown status is shown separately from confirmed completion and from a completed investigation with no finding.

## Optimal UI/UX

### Entry point and information architecture

Add **Cluster Priorities** to the Views menu and make it available as a Golden Layout/Dashboard pane. The new surface should reuse the table, worker, export, loading, and stale-request patterns already established by Network Statistics, while remaining a distinct operational workflow.

Do not bury the feature in global styling settings. A user should be able to open it directly, see why a list exists, and inspect its methodology without altering the network.

### Primary layout

```text
Cluster Priorities
[Profile: Local balanced review v3] [Configure] [Export]

Scope: 43 clusters · TN93 <= 0.015 · as of Nov 18, 2026
Timeline ignored · 39 scored · 4 insufficient data

Rank  Cluster    Priority   Main drivers             Evidence  Review status
1     Cluster 7  82.4       Growth + Spread          100%      Not reviewed
2     Cluster 2  76.1       Recency + Invest. gap     85%      Monitoring
3     Cluster 9  76.1       Growth + Bridging        100%      Not reviewed
—     Cluster 4  Unranked   Missing date + geography  45%      Needs data

[Expanded explanation / detail drawer]
```

The score uses a neutral sequential blue bar plus text; do not encode high priority as danger red or low priority as safe green. The rank, numeric score, drivers, and evidence coverage remain readable without color.

### Table behavior

Default columns:

- rank;
- cluster display label;
- priority score;
- top two contribution drivers;
- recent additions;
- latest event / days since latest event;
- jurisdictions represented;
- cross-group links;
- investigation completeness;
- evidence coverage; and
- analyst review status.

Users can sort and filter every raw metric, but the initial sort is computed rank. The unranked section follows the scored list and can be collapsed. A profile or graph change puts the surface in an `Updating…` state; it must not leave an old rank looking current.

Selecting a row opens the explanation drawer. A separate **Focus cluster in 2D** action may highlight current members through shared selection state. It must not label any selected member with a priority or inferred role.

### Explanation drawer

The drawer should answer five questions without requiring documentation:

1. What was the score and rank?
2. What observations contributed?
3. How was each observation converted to points?
4. What data was missing or excluded?
5. What graph, date, and profile defined the result?

Each measure card shows:

- raw value and denominator;
- coverage and excluded-value counts;
- configured rule in plain language;
- normalized 0–100 signal;
- normalized weight;
- point contribution;
- one-line equation; and
- any quality warning.

Example:

```text
Recent growth                                      24.0 points
8 of 19 members had a qualifying date in the last 90 days.
Previous 90 days: 3. Date coverage: 18/19 (94.7%).
Rule: 0 additions = 0; 10 or more = 100.
Equation: (8 - 0) / (10 - 0) = 0.80
Contribution: 0.80 x 30.0 normalized weight = 24.0 points
```

The drawer footer contains a persistent statement:

> This score prioritizes a cluster for review. It does not identify who transmitted an infection, establish direction, or assign responsibility to any person.

### Configuration drawer

Configuration should use progressive disclosure:

1. **Profile**: name, description, owner/organization text, version, and duplicate/save actions.
2. **Reference and scope**: as-of policy/date, eligible cluster size, active-graph summary, and explicit optional timeline scope when later supported.
3. **Measures**: enable toggle, weight, source field, domain-specific options, low/high anchors, coverage requirement, and live plain-language rule.
4. **Missing data**: evidence floor and preview of how many clusters will be unranked.
5. **Review and apply**: exact formula, affected-cluster count, validation warnings, and profile-version increment.

Weights should show both the entered value and normalized percentage. Changes are previewed in memory and do not replace the active profile until **Apply profile** is chosen. Applying creates a new immutable profile version rather than silently changing the methodology attached to an earlier export.

The app may ship a **Balanced example** profile with equal weights and clearly marked placeholder anchors. The user must confirm or edit field mappings and anchors before the first ranked result. Do not ship disease-specific policy claims as defaults.

### Analyst workflow state

Keep human workflow fields outside the formula:

- `not_reviewed`;
- `monitoring`;
- `review_planned`;
- `response_underway`;
- `closed`; and
- free-text note, subject to the application's existing data-security expectations.

A user may pin a cluster for review or record a status. These actions do not add points. If a team chooses a different order from the computed rank, the export should retain both computed rank and recorded workflow status without calling the difference an “override” unless an explicit override feature with reason and audit history is later designed.

## Data and TypeScript Model

Add a typed model under `src/app/contactTraceCommonServices/cluster-prioritization.model.ts` rather than storing loose keys in `style.widgets`.

Conceptually:

```ts
interface ClusterPriorityProfile {
  schemaVersion: number;
  profileId: string;
  profileVersion: number;
  name: string;
  description?: string;
  asOf: { policy: 'max_eligible_event_date' | 'fixed'; fixedDate?: string };
  minimumClusterSize: number;
  minimumEvidenceWeightFraction: number;
  measures: {
    recentGrowth: RecentGrowthMeasureConfig;
    recency: RecencyMeasureConfig;
    geographicSpread: GeographicSpreadMeasureConfig;
    bridging: BridgingMeasureConfig;
    investigationGap: InvestigationGapMeasureConfig;
  };
}

interface ClusterPriorityMeasureResult {
  key: string;
  availability: 'available' | 'unavailable';
  rawValue: number | null;
  numerator?: number;
  denominator?: number;
  coverage: number | null;
  signal: number | null;
  configuredWeight: number;
  normalizedAvailableWeight: number | null;
  pointContribution: number | null;
  equation: string;
  explanation: string;
  warnings: string[];
}

interface ClusterPriorityResult {
  displayClusterId: number;
  membershipFingerprint: string;
  rank: number | null;
  score: number | null;
  scoreStatus: 'scored' | 'insufficient_data';
  evidenceCoverage: number;
  measures: ClusterPriorityMeasureResult[];
  topDrivers: string[];
  memberCount: number;
  linkCount: number;
}

interface ClusterPrioritySnapshot {
  profile: ClusterPriorityProfile;
  scope: ClusterPriorityScopeSnapshot;
  results: ClusterPriorityResult[];
  inputFingerprint: string;
  generatedAtIso: string;
}
```

Persist the active profile and analyst workflow annotations under a typed `session.state.clusterPrioritization` object. Keep recomputable result caches under `CommonService.temp.analysis`; persist an explicit result snapshot only when needed for an audit/export workflow. Session migration should add a disabled/unconfigured default when the field is absent.

Never add priority or contribution values to node objects or `nodeFields`. That prevents accidental person-level coloring, filtering, labeling, and export.

## Implementation Architecture

### Pure scoring engine

Create `cluster-prioritization.ts` with pure functions for:

- validating and normalizing a profile;
- resolving the common as-of date;
- grouping nodes and links by current cluster;
- computing every raw measure and coverage value;
- applying transforms and the evidence floor;
- calculating contributions and deterministic ranks;
- producing explanations from structured calculation facts; and
- serializing methodology and result export sections.

The equation text should be derived from the same structured inputs used for the score. Do not maintain a separately hand-calculated explanation path that can drift from the engine.

### Worker integration

Cluster scoring is O(nodes + links) for the proposed measures and should run off the main thread. Follow the current Network Statistics path:

- add a `clusterPrioritization` operation to `workers/compute.worker.ts`;
- expose it through `workModule.ts` and `WorkerComputeService`;
- include a request ID/input fingerprint;
- cancel or ignore stale calculations when the graph or profile changes; and
- expose calculating, error, insufficient-data, and completed states.

Pass only the fields required by the active profile, along with normalized IDs, current cluster membership, and visible eligible links. Do not clone the entire session into the worker.

### Shared graph integration

Build the request from the same active graph contract used by `CommonService.tagClusters()` and `buildVisibleClusterSummary()`. Avoid a view-local reimplementation of threshold or subset semantics.

Add a dedicated prioritization update signal or an immutable selector/fingerprint. Do not reuse the current boolean `networkUpdated$` as the only cache key because multiple views consume and reset that flag. Recompute when any of these changes:

- data load or session restore;
- subset filter;
- link metric or threshold;
- nearest-neighbor or link-origin visibility;
- minimum eligible cluster size;
- relevant field values or uncertainty normalization;
- active profile/version; or
- fixed as-of date.

Styling, zoom, layout, node position, and table-local filters do not invalidate the score.

### UI component

Add `visualizationComponents/ClusterPrioritizationComponent` and register it with:

- `app.module.ts`;
- the component/view lookup and Golden Layout registration;
- the Views menu in `microbe-trace-next-plugin.component.html`;
- launch aliases in `CommonService`; and
- the Files/default-view allowlist when direct launch is supported.

Reuse PrimeNG table and dialog patterns, but implement the explanation as a keyboard-accessible side drawer or inline expandable region that remains usable in a Dashboard pane.

### Cross-view behavior

- **2D Network:** `Focus cluster` highlights members using the existing shared selection mechanism; it does not change node style permanently or attach priority fields.
- **Map:** an optional `View on Map` action focuses eligible cluster members while the priorities surface continues to show geographic coverage, including members without mappable coordinates.
- **Table:** the existing Cluster table may expose score and evidence coverage only through an explicit cluster-priority projection. Do not copy the score onto node rows.
- **Network Statistics:** link to Cluster Priorities from the Clusters section. Continue to show structural statistics separately from operational priority.
- **Dashboard:** all panes share one active profile and result snapshot for a session. A pane must never calculate against a different graph silently.
- **Session restore:** restore the profile, mappings, as-of policy, and workflow annotations; validate the input fingerprint before showing a persisted result as current.
- **Export:** export the active score snapshot, not a fresh calculation with a different clock or hidden defaults.

## Export and Auditability

CSV/XLSX export should contain:

1. **Cluster priorities**: rank, score, status, cluster display label, cluster size, each raw metric, contribution, coverage, evidence coverage, top drivers, and workflow status.
2. **Score explanations**: one row per cluster/measure with numerator, denominator, transform anchors, signal, weight, points, equation, and warnings.
3. **Methodology**: profile ID/version/name, formula, enabled measures, mappings, weights, anchors, evidence floor, as-of rule/date, graph scope, cluster-definition inputs, generated time, and input fingerprint.

Member identifiers should be excluded by default. If a user needs a member line list, use the existing secured Table/export workflow with an explicit scope warning rather than embedding it in the priority export.

Printable or image exports should include the profile name/version, as-of date, graph scope, evidence warning, and the non-directionality statement.

## Accessibility, Privacy, and Responsible Use

- Meet keyboard interaction and focus-order expectations for the table, configuration drawer, and explanation drawer.
- Announce recalculation completion and rank changes through a polite live region without reading the entire table.
- Pair every bar and chip with text; do not rely on color.
- Use neutral sequential colors and avoid safe/danger semantics.
- Keep person identifiers out of score explanations, priority exports, analytics events, and error logs.
- Do not provide a “top bridge people,” “most infectious,” “source,” or “superspreader” view.
- Do not use protected demographic fields as automatic defaults or suggestions for bridging. If local governance permits a sensitive field, the UI should warn that the profile may create inequitable prioritization and require an explicit confirmation.
- Show coverage by measure so systematic missingness is visible. Product validation should compare missingness and ranking patterns across locally relevant groups without exposing those groups in routine priority output.
- Preserve the difference between unknown, not collected, withheld, in progress, complete, and confirmed negative states.
- Keep all calculations client-side under the application's existing data-protection model.

## Delivery Plan

### Slice 0: Product and semantic contract

- Confirm the operational meaning and locally acceptable name of each measure.
- Decide which event date, geography, and investigation-status fields the first fixture will use.
- Validate the cross-group-link definition of bridging with epidemiology, privacy, and community-engagement stakeholders.
- Define the example profile, clearly marking its anchors as examples.
- Create a fixture with at least four clusters, ties, missing fields, withheld geography, incomplete investigations, and cross-group links.
- Record expected raw metrics, coverage, signals, contributions, ranks, and unranked outcomes by hand.

Exit: stakeholders can reproduce the fixture scores without MicrobeTrace.

### Slice 1: Typed engine and worker

- Implement profile/result types and validation.
- Implement deterministic cluster fingerprints and scope snapshot.
- Implement the five raw measures, transformations, evidence floor, score, ranking, and structured explanations.
- Add worker execution, stale-response protection, and result caching.
- Add unit, property, worker-contract, and performance tests.

Exit: pure and worker calculations match the hand-worked fixture exactly.

### Slice 2: Read-only priority surface

- Register the Cluster Priorities view.
- Add scope/methodology banner, ranked and unranked tables, loading/error/empty states, and explanation drawer.
- Add keyboard and screen-reader support.
- Add cluster focus action without person-level priority styling.
- Use an in-code example profile for the fixture while configuration UX is completed.

Exit: an analyst can inspect and reconstruct every score in the browser.

### Slice 3: Configuration, persistence, and export

- Add the profile configuration drawer with validation and preview.
- Version applied profiles and persist them in the session.
- Add analyst workflow status and notes separately from scoring.
- Add CSV/XLSX methodology and explanation exports.
- Add session migration and stale-snapshot detection.

Exit: a configured profile survives save/reopen and exports reproduce the visible result.

### Slice 4: Cross-view integration and hardening

- Add 2D/Map focus actions and a Network Statistics link.
- Verify Dashboard synchronization and graph-invalidation rules.
- Add privacy review, terminology review, visual regression, large-network performance budgets, and full Cypress journeys.
- Add documentation for profile governance and responsible interpretation.

Exit: all dependent surfaces agree on cluster membership and no person-level priority artifact is created.

## Test Strategy

### Unit and property tests

Cover:

- date-window boundary inclusion and exclusion;
- common as-of date selection;
- duplicate member IDs;
- future, invalid, uncertain, and missing dates;
- geography normalization and withheld/unknown categories;
- cross-group link numerator, denominator, minimum-link, and coverage rules;
- investigation-status mapping and complete-with-no-finding semantics;
- every transform boundary and validation error;
- scores constrained to 0–100;
- invariance when all weights are multiplied by the same constant;
- unavailable measures never becoming zero;
- evidence-floor behavior;
- deterministic ties and fingerprints;
- explanation numbers matching calculation inputs; and
- exports containing the exact active profile and scope.

### Angular/component tests

Cover:

- loading, error, empty, scored, and unranked states;
- configuration validation and normalized-weight display;
- drawer focus trapping and focus return;
- live-region updates;
- stale result removal during recalculation;
- no node field or person label added by calculation; and
- a restored snapshot marked stale when its input fingerprint differs.

### Cypress journeys

Add a focused journey that:

1. uploads the deterministic prioritization fixture;
2. opens Cluster Priorities and verifies the scope banner;
3. checks expected ranks, tie behavior, and the unranked section;
4. expands a score and verifies a raw equation and contribution;
5. changes a weight/anchor and verifies the preview then applied rank;
6. changes the network threshold or subset and verifies membership and scores recompute together;
7. focuses a cluster in 2D and verifies no member receives a priority/source label;
8. saves and reloads the session and verifies the profile version and result;
9. exports and verifies result, explanation, and methodology sections; and
10. confirms member identifiers are absent from the default priority export.

Run the relevant Cluster Priorities spec first, then the filtering, minimum-cluster-size, Network Statistics, Dashboard propagation, and session round-trip regression suites.

### Performance

Use worker benchmarks on representative large fixtures. Target:

- no long task over 100 ms on the UI thread due to score calculation;
- cancellation or stale-response rejection during rapid filter changes;
- linear growth with nodes and eligible links for the five initial measures; and
- no full-session structured clone into the worker.

Set a supported-fixture wall-clock budget after measuring current target hardware rather than hard-coding an unvalidated promise in the UI.

## Acceptance Criteria

The epic is ready when:

- a user can configure and rank clusters using any subset of the five measures;
- no person receives a priority score, rank, source label, superspreader label, or bridging label;
- every cluster score expands into raw observations, denominators, coverage, rules, weights, equations, and contributions that sum to the displayed score;
- the same input graph, profile version, and as-of date produce deterministic scores and ranks;
- adding or removing an unrelated cluster does not change another cluster's raw score;
- missing measures remain unavailable, evidence coverage is visible, and clusters below the evidence floor are unranked;
- growth and recency use a visible common as-of date and configured event field;
- geographic spread does not imply precision beyond the configured jurisdiction field;
- bridging is calculated and presented only at cluster aggregate level;
- investigation unknown/in-progress states are not treated as complete or confirmed negative;
- changing a shared graph filter invalidates and recomputes results without showing stale ranks as current;
- styling, layout, zoom, and Table-local filters do not change scores;
- applied profiles, workflow status, and methodology survive session save/reopen;
- default exports exclude member identifiers and include a reproducible methodology;
- keyboard and screen-reader users can configure, sort, inspect, and export the same information available visually; and
- automated regression coverage proves cross-view membership, session, export, and responsible-language contracts.

## Risks and Safeguards

### A composite score can look more authoritative than it is

Safeguard: call it a configurable review-priority score, show the profile and evidence coverage beside it, expose every contribution, avoid universal defaults, and keep response decisions separate.

### Rankings can amplify data-quality and surveillance biases

Safeguard: show field coverage and exclusions, unrank insufficient evidence, avoid hidden missing-data penalties, review missingness patterns, and require local profile governance.

### Geographic spread can expose small or sensitive groups

Safeguard: use approved jurisdiction levels, show aggregate counts, exclude member lists from default export, and respect withheld values and local suppression rules.

### “Bridging” can be mistaken for blaming a person

Safeguard: define it as aggregate cross-group link fraction, never show endpoints or person centrality in the score, and use explicit non-directionality language.

### Cluster IDs and ranks change after filtering

Safeguard: show the graph scope, use internal membership and input fingerprints, recalculate immediately, and never imply that a numeric display ID is a longitudinal identity.

### Configuration changes can break auditability

Safeguard: version immutable applied profiles and attach the exact profile and scope to saved/exported snapshots.

### Different views can disagree about membership

Safeguard: build requests from the shared active graph and cluster calculation rather than filtering again inside the priority component.

## Explicitly Out of Scope

- ranking people, contacts, or providers;
- identifying a source, index case, transmission direction, or superspreader;
- using person-level degree or betweenness as a proxy for infectiousness;
- predicting future transmission with machine learning;
- causal claims about why a cluster grew;
- automatic allocation of staff, funding, or services without human review;
- universal disease-specific scoring policy;
- longitudinal cluster lineage inference in the first release;
- backend collaboration, role-based approval, or cross-jurisdiction data exchange; and
- automatically selecting sensitive demographic fields for scoring.

## Open Product Decisions

1. Which event-date semantics are valid for each intended disease and workflow?
2. Should recent growth default to recent count or recent share for the first supported profile?
3. Which geography levels are approved, and what minimum coverage/suppression rules apply?
4. Is cross-group link fraction the locally intended meaning of “bridging,” and which operational fields may be used?
5. What status vocabulary and denominator define an eligible investigation?
6. What minimum evidence-weight fraction should local governance require?
7. Should teams use the term “cluster,” “network,” or a locally preferred alternative in community-facing exports?
8. Which session/export workflows require a persisted result snapshot rather than deterministic recomputation?
9. Who may create or approve a profile, even if the first release remains single-user and client-side?
10. Which current graph controls belong in the cluster-definition fingerprint for mixed genetic and epidemiologic link datasets?

## Guidance Informing the Design

CDC guidance supports routine, locally defined, revisable cluster-prioritization criteria; review of multiple data sources; attention to growth, geography, data completeness, and investigation status; and ongoing human review rather than a one-time automated conclusion. It also states that molecular analyses should not be interpreted as direct transmission or transmission direction and emphasizes non-stigmatizing, people-first communication.

- [CDC: Cluster Detection and Response Guidance for Health Departments](https://www.cdc.gov/hivpartners/php/cdr/health-department-guidance.html)
- [CDC: HIV Cluster Detection and Response](https://www.cdc.gov/hivpartners/php/cdr/)
- [CDC: Prioritizing TB Genotype Clusters for Further Investigation and Public Health Action](https://www.cdc.gov/tb/php/prioritizing-genotype-clusters/index.html)

These sources inform product safeguards and review concepts; they do not define the example formula or weights in this plan.


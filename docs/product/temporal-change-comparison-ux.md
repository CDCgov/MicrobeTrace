# Temporal Change Comparison UX

## Epic description

Compare the current timeline checkpoint with a previous or selected baseline. Highlight new or reactivated cases, new connections, cluster growth and merges, and links that connect previously separate clusters, while fading historical nodes for context. This turns timeline playback into an explanation of change without altering current-state statistics or duplicating threshold sensitivity analysis.

## Recommendation

Implement this as an optional **Highlight changes** layer inside the existing Timeline experience, not as a separate analysis view. Timeline continues to choose the dated state; the comparison layer explains the difference between that state and a baseline.

The default comparison should be **Previous checkpoint** because it answers “what just changed?” with no extra setup. Analysts can later choose the start of the selected range or a custom date when they need a broader comparison.

Threshold sensitivity remains separate: it compares network structure across genetic-distance cutoffs while holding the dated dataset state constant. Temporal comparison holds filtering rules constant and compares dated states.

## User intent

An analyst should be able to answer these questions without memorizing the previous frame:

- Which cases and connections are new?
- Which existing clusters grew?
- Did two or more clusters merge?
- Did a new connection join clusters that were previously separate?
- Did a previously quiet cluster become active again?
- What historical context led to the current network?

## Entry point and controls

Keep the controls in **Global Settings → Timeline**.

1. **Timeline By** — existing date-field selection.
2. **Range Start / Range End** — existing timeline bounds.
3. **Highlight changes** — new switch; off by default so existing timeline behavior is unchanged.
4. **Compare with** — shown only when Highlight changes is on:
   - Previous checkpoint (default)
   - Start of selected range
   - Custom date
5. **Historical context** — a simple Show/Hide choice for the first release. When shown, historical nodes and links use a fixed low emphasis. Fine-grained opacity can be added later only if users need it.

The global timeline gains a baseline marker and a labeled comparison interval. A compact change summary sits immediately above the timeline: for example, **4 new cases · 3 new links · 1 cluster merge · 1 reactivated cluster**.

## Core interaction

1. The analyst selects a date field and range as they do today.
2. They turn on **Highlight changes**.
3. The app uses the previous checkpoint as the baseline and keeps the current timeline handle as the comparison date.
4. Scrubbing or playback updates the overlay and summary. The network layout stays stable across adjacent checkpoints.
5. Pausing enables inspection. Selecting a highlighted case, link, or cluster explains why it is classified as changed and shows its baseline and current values.
6. Turning Highlight changes off returns to the normal timeline without changing the selected dates, styles, filters, or statistics.

## Visual language

Existing node and link colors may already encode epidemiologic fields, so change status must not replace those fills.

| State | Visual treatment | Meaning |
| --- | --- | --- |
| Unchanged and active | Existing styling | Present in both baseline and current state |
| New case | Strong outer ring plus a small `+` marker | Present now, absent at baseline |
| New connection | Strong parallel/halo stroke | Present now, absent at baseline |
| Cluster-joining link | New-link treatment plus dashed outer stroke and join icon | New link whose endpoints belonged to different baseline components |
| Expanded cluster | Emphasized hull boundary with added area indicated | Matched baseline component gained cases or links |
| Merged cluster | Hull boundary plus merge label | One current component overlaps two or more baseline components |
| Reactivated cluster | Reactivation marker on the cluster label/hull | Cluster received new activity after the defined quiet period |
| Historical context | Low-opacity neutral rendering | Previously present but not active in the current state |

Color reinforces these states but never carries the meaning alone. Rings, line styles, icons, labels, and the legend remain available for color-vision deficiencies and when screenshots are printed in grayscale.

Avoid continuous pulsing. A short transition when a checkpoint changes is acceptable, but the settled state must be static and must honor reduced-motion settings.

## Comparison semantics

Let the baseline graph be `Gᵦ = (Vᵦ, Eᵦ)` and the current graph be `Gₜ = (Vₜ, Eₜ)`, after applying the same non-temporal filters and threshold.

- **New case:** `Vₜ − Vᵦ`.
- **New connection:** `Eₜ − Eᵦ`.
- **Cluster-joining link:** a new connection whose endpoints were in different connected components in `Gᵦ`. Use this label in the UI instead of “bridge” to avoid confusion with the stricter graph-theoretic bridge definition.
- **Expanded cluster:** a current component matched to a baseline component by node overlap and containing new nodes or links.
- **Merged cluster:** a current component with meaningful overlap with two or more baseline components.
- **Historical context:** nodes or links in the selected history scope that are not active in `Gₜ`.
- **Reactivated cluster:** a matched cluster with current activity following a configurable quiet period. This requires a defined activity date and window, so it is deferred until the data semantics are validated.

Cluster display IDs can be recalculated by existing filtering, so comparison must maintain a separate lineage identifier. Match components primarily by node overlap; do not infer lineage from the current numeric cluster ID.

## Statistics and selection contract

The active graph remains the sole source for current timeline statistics, tables, exports, and cluster calculations. Historical context is a rendering layer and must not inflate counts or change threshold results.

- Summary counts report changes between the baseline and current active graphs.
- Faded historical elements are excluded from current counts and cluster membership.
- Selecting historical context may open read-only details, but it does not silently add the element to the active selection or downstream tables.
- Threshold, minimum cluster size, network subset, and nearest-neighbor settings apply consistently to both comparison states.
- If a non-temporal filter changes, recompute both states and clearly reset the comparison summary.

## Detail and explanation behavior

Hover or keyboard focus gives a short explanation:

- **New case:** “First present at this checkpoint.”
- **New connection:** “First present at this checkpoint.”
- **Cluster-joining link:** “This new connection joins Cluster A and Cluster B from the baseline.”
- **Merged cluster:** “Contains cases from 2 baseline clusters; 4 cases were added.”
- **Reactivated cluster:** “New activity after 28 days with no dated additions.”

Selecting an item can open the existing details surface with a small **Change since baseline** section. Do not create a separate permanent inspector for the first release.

## Empty, incomplete, and ambiguous states

- No differences: show “No network changes between these checkpoints.”
- Baseline equals current date: disable the overlay and explain that the dates must differ.
- Missing/invalid dates: exclude those records from temporal classification and report the excluded count; do not label them as historical.
- No stable component match: label the current component as new rather than presenting a speculative merge.
- Timeline playback: keep the summary visible, but defer detailed tooltips until playback pauses.
- Large graph: preserve the summary and new-case/new-link emphasis first; hull transitions may be suppressed for performance.

## Accessibility

- The switch, baseline choice, historical-context choice, timeline markers, and highlighted network elements are keyboard reachable.
- Dynamic summary text uses a polite live region, updated at meaningful checkpoints rather than on every animation frame.
- Every status has a non-color cue and a text equivalent.
- Baseline and current markers have explicit accessible names and dates.
- Focus and selection styling remain stronger than change styling so the two states are not confused.
- Reduced-motion mode removes checkpoint transition animation.

## Recommended delivery slices

### MVP: explain the immediately previous checkpoint

- Highlight changes switch in the Timeline tab.
- Previous-checkpoint baseline.
- New cases and new connections.
- Cluster expansion and merge classification.
- Cluster-joining link classification.
- Faded historical context that is excluded from active statistics.
- Stable adjacent-checkpoint layout, compact summary, legend, and accessible explanations.

### Follow-up: analyst-selected comparison

- Start-of-range and custom-date baselines.
- Comparison details in the existing inspector.
- Session persistence and export of the comparison state.
- Map-specific comparison presentation.

### Validate before building

- Dormant-to-active classification and its quiet-period definition.
- Animated hull interpolation.
- Comparison across changed thresholds or filters.
- Automatic narrative summaries.

## Acceptance signals

- An analyst can identify new cases, new links, cluster growth, and cluster merges without replaying the previous frame from memory.
- Turning the overlay on or off does not change active membership, statistics, threshold recommendations, or saved styling.
- The same baseline/current pair produces the same change classification after pause, scrub, playback, and session restore.
- Historical context is visually available but excluded from all current-state totals.
- Cluster merges are based on component lineage rather than unstable numeric cluster IDs.
- Change meaning remains understandable without color and with reduced motion.

## Open product decisions

1. Does “previous checkpoint” mean the previous distinct record date, previous playback step, or a fixed interval such as seven days?
2. Which node date represents case appearance when multiple epidemiologic dates exist?
3. Can links have their own event date, or should a link appear when both endpoint cases are active?
4. What quiet period and event type define a reactivated cluster?
5. Should historical context include only the baseline state or everything before the current date?


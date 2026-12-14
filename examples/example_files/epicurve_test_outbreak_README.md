# HIV cluster Epi Curve example

The included [HIV outbreak dataset](epicurve_test_outbreak.csv) is a fully synthetic node list for exercising the Epi Curve view. It mimics a six-month HIV transmission-cluster investigation with staggered introductions, overlapping waves, reporting delays, linkage-to-care delays, and a small number of incomplete records. It is not surveillance data and must not be used for epidemiologic inference. Use this included dataset directly.

## Load the data

1. Import the [HIV outbreak dataset](epicurve_test_outbreak.csv) as a node list.
2. Use `_id` as the node identifier.
3. Leave **Sequence** set to `None` if you only want to explore Epi Curve.
4. Open the **Epi Curve** view and its settings.

The file contains 160 records across four investigation zones. There are 155 populated diagnosis dates, 160 report dates, and 143 linkage-to-care dates.

## Scenario 1: single-series curve and stacked colors

- **Graph Type:** `Single Date Field`
- **Date Field:** `Diagnosis date`
- **Bin Size:** `Week`
- **Epi Curve:** `Noncumulative`
- In **Order & Color**, set **Color By** to `Exposure category` or `Investigation zone`.

This exercises weekly binning, stacked bars, automatic and custom stack ordering, category colors, legends, tooltips, and the inclusion summary. The summary should report 155 plotted records and 5 records excluded because the diagnosis date is blank. Switch the curve to **Cumulative** to test running totals by stack segment.

## Scenario 2: layered bars and cumulative lines

Choose **Multi: Overlay**, add three series, and configure all four cards:

| Series | Date field | Value field | Aggregation | Cumulative | Type | Style |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Diagnosis date` | `Case weight` | `Sum` | Off | Bar | — |
| 2 | `Diagnosis date` | `Cumulative diagnoses` | `Last` | Off | Line | Solid |
| 3 | `Health department report date` | `Cumulative reports` | `Last` | Off | Line | Dashed |
| 4 | `Linkage to care date` | `Cumulative care linkages` | `Last` | Off | Line | Solid |

Use daily or weekly bins. This exercises four series, Overlay rendering, `Sum` and `Last`, line styles, series labels, per-series inclusion summaries, and mixed axes. With **Axis** set to `Automatic`, the bar series uses the right axis and the lines use the left axis. Choose `Left` or `Right` on a series card to assign its axis manually. In **Order & Color**, the bar can also be stacked by `Investigation zone` because it uses `Sum` with a single bar series.

As an alternate running-total test, use `Case weight` with **Sum** and turn **Cumulative** on for a line series. Its final value should match the corresponding populated date count.

## Scenario 3: side-by-side operational delays

Choose **Multi: Side by Side** and use Count aggregation with these date fields:

1. `Specimen collection date`
2. `Diagnosis date`
3. `Health department report date`
4. `Linkage to care date`

Display all four series as bars with weekly bins. This exposes the expected movement between specimen collection, diagnosis, reporting, and care linkage while exercising grouped bars, independent colors, series removal, and the four-series limit.

## Scenario 4: numeric aggregations

Use `Diagnosis date` with one of these combinations:

- `CD4 count at diagnosis` + **Average** for average clinical values by bin.
- `CD4 count at diagnosis` + **Median** for the middle clinical value by bin.
- `Contacts named` + **Sum** for public-health workload by bin.
- `Cumulative diagnoses` + **Last** for a precomputed cumulative line.
- `Case weight` + **Sum** for an explicit count-equivalent series.

To compare statistics directly, add two series using `Diagnosis date` and `Viral load copies per mL`, with **Average** on one and **Median** on the other. Their automatic legend and tooltip labels end in `(Ave.)` and `(Median)`. Other numeric aggregations are labeled `(Last)` or `(Sum)`. Enter a **Series Label** to supply your own name.

These fields cover every aggregation option when combined with ordinary Count.

With **Cumulative** off, the value produced by the selected aggregation is plotted for each bin. With it on, each bin's aggregated value is added to a running total, and the total is plotted. Leave it off for fields that already contain cumulative totals. Hover over **Aggregation** for definitions of all five options.

For numeric series, **Skip missing values** defaults to unchecked. Check it to break a line or omit a bar when a bin has no valid numeric values. Real zeros remain valid. Bins with some valid values still aggregate those values. Count does not use this option.

## Appearance, titles, and annotations

Useful appearance checks include:

- Switch **Bin Size** among Day, Week, and Month.
- Set **Tick Unit** to Day, Week, or Month and change the interval.
- Move the legend to Left, Top, Right, Bottom, and Hide.
- Change label and legend sizes.
- In **Order & Color**, reorder stack categories and assign custom colors and transparency.
- In **Appearance > Chart Text**, optionally enter a **Chart Title** and **Footnote**. Both start empty. The title appears at the top center; the footnote appears below the axes and legend.
- Customize axis titles in **Appearance > Labels**. Resize the pane or increase label sizes to check wrapping.
- Add the entries below in **Annotations**, then export PNG and SVG to check chart text and annotations. Save and reopen a session to check that settings are restored.

Suggested annotations:

| Date | Label |
| --- | --- |
| `2025-01-06` | `first cluster signal detected` |
| `2025-02-14` | `enhanced testing launched` |
| `2025-03-24` | `mobile linkage-to-care team deployed` |
| `2025-06-16` | `investigation transitioned to routine monitoring` |

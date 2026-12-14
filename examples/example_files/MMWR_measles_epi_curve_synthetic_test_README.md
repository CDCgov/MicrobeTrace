# Synthetic test data: MMWR-style Epi Curve

`MMWR_measles_epi_curve_synthetic_test.csv` contains 273 daily rows of synthetic test data for demonstrating an MMWR-style Epi Curve overlay. It spans January 1–September 30, 2025, with case-count bars and two precomputed cumulative vaccination series. This is a user-facing chart demonstration, not real surveillance data or a validated reconstruction of published CDC values. Automated Epi Curve tests use separate Cypress fixtures.

## Provenance and real-report comparison

The included CSV was created as a fixed synthetic example. Its daily case counts total 84, and its illustrative vaccination curves end at 61,000 and 39,500 doses. The CSV marks its column names and record identifiers as synthetic. The 2024 comparison series uses dates aligned to the 2025 x-axis. Load the included CSV directly.

For a real figure with the same arrangement of case bars and solid/dashed cumulative vaccination lines, see Stanislawski E, Romero A, Holzinger N, et al., [Measles Outbreak — New Mexico, 2025](https://www.cdc.gov/mmwr/volumes/75/wr/mm7509a1.htm), published March 12, 2026, in MMWR 75(9):111–115; DOI: [10.15585/mmwr.mm7509a1](https://doi.org/10.15585/mmwr.mm7509a1). Compare the report's **Figure**. That report describes 99 outbreak-related cases and reports 61,592 versus 39,847 MMR doses for January 1–September 26, 2025 and 2024, respectively. This citation is a visual reference; the test CSV does not reproduce the report's numerical data.

## Load the data

1. Import `MMWR_measles_epi_curve_synthetic_test.csv` as a node list.
2. Use `ID` as the node identifier.
3. Open the **Epi Curve** view and its settings.

## Graph settings

- **Graph Type:** `Multi: Overlay`
- Click **Add series** twice so Series 1, Series 2, and Series 3 are available.
- **Date Field:** `Synthetic case date`
- **Value Field 1:** `Synthetic measles case count`
- **Aggregation 1:** `Sum`
- **Cumulative 1:** `Off (per bin)`
- **Series Label 1:** `Synthetic measles case count`
- **Series Type 1:** `Bar`
- **Date Field 2:** `Synthetic MMR date 2025`
- **Value Field 2:** `Synthetic cumulative MMR doses 2025`
- **Aggregation 2:** `Last`
- **Cumulative 2:** `Off (per bin)`
- **Series Label 2:** `Synthetic MMR doses 2025`
- **Series Type 2:** `Line`
- **Line Style 2:** `Solid`
- **Date Field 3:** `Synthetic MMR date 2024 comparison`
- **Value Field 3:** `Synthetic cumulative MMR doses 2024`
- **Aggregation 3:** `Last`
- **Cumulative 3:** `Off (per bin)`
- **Series Label 3:** `Synthetic MMR doses 2024 comparison`
- **Series Type 3:** `Line`
- **Line Style 3:** `Dashed`
- **Bin Size:** `Day`
- **Series 1 color:** `#9ec5e5`
- **Series 2 color:** `#005bbb`
- **Series 3 color:** `#005bbb`

Each series card shows its assigned axis. With **Axis** set to `Automatic`, line series use the left axis and bar series use the right axis in this mixed chart. Charts containing only bars or only lines use the left axis. Choose `Left` or `Right` to assign a series manually.

Use `Last` with cumulative turned off for the two line series because their source columns already contain cumulative totals. This also preserves the correct end-of-period value if you switch to weekly or monthly bins, instead of summing repeated cumulative values.

## Legend and labels

- **Tick Unit:** `Day`
- **X-axis Interval:** `14`
- **Legend Position:** `Top`

## Titles and axes

Both **Chart Title** and **Footnote** start empty. Enter the optional text below in **Appearance > Chart Text**. The title is centered above the chart; the footnote appears below the axes and legend. Set axis titles in **Appearance > Labels**. All are included in PNG and SVG exports.

- **Chart Title:** `SYNTHETIC TEST DATA — Daily measles case counts and cumulative MMR doses, 2024 and 2025`
- **X-axis Title:** `Onset date`
- **Left Y-axis Title:** `Cumulative no. of MMR doses`
- **Right Y-axis Title:** `No. of measles cases in 2025`
- **Footnote:** `Synthetic test values for demonstrating chart features; not CDC surveillance data. MMR = measles, mumps, and rubella.`

## Annotations

Add these reference-scenario entries in the **Annotations** tab. Their dates match the report's timeline; the CSV values remain synthetic:

| Date | Label |
| --- | --- |
| `2025-02-14` | `measles outbreak declared` |
| `2025-08-14` | `end of last patient's infectious period` |
| `2025-09-26` | `measles outbreak declared over` |

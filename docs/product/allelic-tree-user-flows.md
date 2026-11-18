# Allelic Tree User Flows

## Fixtures

Use `cypress/fixtures/allelic-profiles.csv` for a fast six-sample walkthrough.

Use `cypress/fixtures/allelic-rich-showcase.csv` for the complete showcase. It contains:

- 240 original samples;
- 48 unique allele profiles with five samples per profile;
- 18 allele loci;
- nine metadata fields;
- five region values inside every collapsed profile, producing five-segment pies;
- three populated profile-quality bands: 32 Moderate profiles, eight Good profiles, and eight High profiles;
- two disconnected components under the default 80% minimum-overlap rule;
- missing calls represented by `-`;
- enough metadata variation to exercise styling, filtering, selection, focus, rerooting, and exports.

## Flow 1: Build the rich Allelic MST forest

1. Add `cypress/fixtures/allelic-rich-showcase.csv` from the Files view.
2. Confirm that MicrobeTrace recognizes it as **Allele profile** and chooses `sample_id` as the sample identifier.
3. Select **Configure**.
4. Keep `locus01` through `locus18` selected as loci.
5. Clear these metadata columns from the locus selection:
   `region`, `facility`, `ward`, `collection_date`, `specimen`, `resistance`, `cohort`, `patient_group`, and `care_status`.
6. Keep **Mismatch count among comparable loci** and **80%** minimum overlap.
7. Review the expected summary: 240 samples, 48 profiles, 18 loci, and 1,128 estimated profile comparisons.
8. Use the configuration and launch.

Expected result: 48 visible profiles, 46 branches, and a warning explaining that two disconnected components remain under the overlap policy.

## Flow 2: Review allele-call completeness

1. In the rich tree, select **Style tree**.
2. Set **Color by** to `Profile quality`.
3. Review the completeness legend:
   - Complete: 100% of selected loci called;
   - High: 90–99%;
   - Good: 85–89%;
   - Moderate: 80–84%;
   - Low: below 80%.
4. Select **High (90–99%)** in the legend.

Expected result: 40 samples across eight collapsed profiles are selected. The rich fixture also contains 40 Good samples and 160 Moderate samples, so the nodes visibly use three quality colors.

## Flow 3: Display five-segment profile pies

1. In the rich tree, select **Style tree**.
2. Set **Color by** to `Region`.
3. Keep **Pie segments** and **Legend** enabled.
4. Search for `RICH-001` and inspect the selected profile.

Expected result: the profile contains `RICH-001` through `RICH-005`. The Region legend lists North, South, East, West, and Central, and every profile node pie contains five equal segments. The compact member-metadata summary displays the first four values; use the legend to see and select all five.

Try `Facility`, `Ward`, `Specimen`, or `Resistance` to see different multi-category combinations. Use `Cohort` when you want profiles to resolve to one category instead of a mixed pie.

## Flow 4: Select metadata groups and connect profiles

1. Color the tree by `Region`.
2. Select **North** in the legend. This selects 48 member samples distributed across the tree.
3. Ctrl-click **East** in the legend to add another 48 samples.
4. Inspect the multi-selection summary and selected-profile list.
5. Select two individual profiles with Ctrl-click and choose **Connect selected**.
6. Toggle between **Dim outside** and **Hide outside**.
7. Choose **Full tree** to restore the complete forest.

Expected result: selection is sample-based even though the rendered nodes are collapsed profiles. Connecting profiles shows the minimal subtree without changing the stored MST topology.

## Flow 5: Filter without losing collapsed membership

1. Choose **Filter data**.
2. Set field to `facility`, match to **Equals**, and value to `North General`.
3. Apply the filter and review the filter chip and hidden-sample count.
4. Inspect a remaining profile. A profile remains visible when at least one member matches.
5. Clear the individual chip, then use **Clear tree filters** after combining a filter with a timeline range.

Expected result: filters operate on original samples, while visibility is projected onto collapsed profiles. Clearing filters restores the full analysis.

## Flow 6: Compare layouts and change the display root

1. Switch between **Rectangular** and **Radial** layouts.
2. Search for `RICH-001` and choose **Use as display root**.
3. Confirm that the method strip reports `Display root RICH-001`.
4. Open **Style tree** and reset the display root.

Expected result: the orientation and coordinates change, but profile membership, edge weights, and forest topology remain unchanged.

## Flow 7: Inspect and export reproducible results

1. Search for `RICH-001`.
2. Use the member checkboxes to select only a subset of its five samples.
3. Open **Export** and download:
   - PNG image;
   - SVG image;
   - Edge CSV;
   - Membership CSV;
   - QC CSV;
   - Analysis JSON.
4. Confirm that the membership CSV distinguishes profiles from samples and that the QC CSV includes called and missing locus counts for each sample.

Expected result: exports preserve the analysis method, overlap policy, profile membership, component count, and provenance needed to interpret the view.

## Flow 8: Fast diagnostic walkthrough

Use `cypress/fixtures/allelic-profiles.csv` when you want a shorter test:

1. Remove `region` from the locus selection.
2. Choose normalized mismatch and 75% minimum overlap.
3. Launch and search for `ISO-002`.
4. Confirm that `ISO-001` and `ISO-002` share one collapsed profile.
5. Select individual members, focus a branch, apply a region filter, switch layouts, and export the result.

This fixture is best for quick regression checks. The rich showcase is better for demonstrations and visual evaluation.

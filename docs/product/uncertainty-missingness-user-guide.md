# Uncertainty and Missingness End User Guide

MicrobeTrace can preserve the difference between a recorded finding, a confirmed negative result, and information that is missing for a specific reason. This prevents blank cells, incomplete investigations, approximate values, and negative findings from being treated as though they mean the same thing.

The current feature works during file review, in the Table view, in exported table data, and in saved MicrobeTrace sessions. You do not need uncertainty columns to use MicrobeTrace; the review appears only when the uploaded data contains recognized evidence metadata.

## Quick Start

1. Add companion columns to a node or link CSV file using the naming patterns in this guide.
2. Drag the file onto the MicrobeTrace welcome screen or select it with the file picker.
3. Look for the **Data quality and uncertainty** card at the top of Files, above the file-mapping row.
4. Select **Review details** to inspect the detected states, uncertainty, and validation issues.
5. Confirm the file type and ID, sequence, source, or target mappings as usual.
6. Select **Launch**.
7. Open Table and display the generated `<field> value state` columns.

## What the Value States Mean

| Displayed state | Meaning | Example |
| --- | --- | --- |
| Observed | A value or finding was recorded. It can still be approximate or low quality. | An exposure date was reported. |
| Confirmed negative | The observation or investigation was completed and produced a negative result. | A completed investigation found no contact. |
| Unknown | The value is not known and no more specific reason was supplied. | The exposure location is blank. |
| Not collected | The value was expected but was not collected or the investigation was not started. | No interview was conducted. |
| Not applicable | The field does not apply to this record. | A treatment date does not apply to an untreated case. |
| Withheld | A value exists but is intentionally unavailable. | A location was suppressed for privacy. |

An empty value defaults to **Unknown** unless a status column supplies a more specific reason.

> A raw value such as `No` is not automatically a confirmed negative. Put `confirmed negative` in the companion status column when the negative result has been explicitly established.

## Preparing a File

Start with an ordinary data column, such as `contact_result`, `exposure_date`, `location`, or `sequence`. Add one or more companion columns by appending a supported role to the original field name.

| Companion column | Purpose | Example value |
| --- | --- | --- |
| `<field>_status` | Explains whether the value was observed, negative, or missing. | `not collected` |
| `<field>_lower` | Supplies the lower bound of a date or numeric range. | `2026-10-12` |
| `<field>_upper` | Supplies the upper bound of a date or numeric range. | `2026-10-15` |
| `<field>_precision` | Describes the precision of the value. | `state`, `city`, or `month` |
| `<field>_probability` | Supplies a probability from 0 through 1. | `0.75` |
| `<field>_quality` | Records an assessment such as pass, warning, fail, or not assessed. | `warning` |
| `<field>_source` | Records where the information came from. | `case interview` |
| `<field>_method` | Records how the value was measured or derived. | `inferred from household` |

The suffix can be separated from the field name with an underscore, double underscore, space, or hyphen. Matching is not case-sensitive. For predictable imports, underscores and the canonical values below are recommended.

### Recommended Status Values

- `observed`
- `confirmed negative`
- `unknown`
- `not collected`
- `not applicable`
- `withheld`

Spaces and hyphens are normalized, so values such as `confirmed_negative` and `confirmed negative` are equivalent.

### Recommended Quality Values

- `pass`
- `warning`
- `fail`
- `not assessed`
- `unknown`

## Included Test Dataset

The repository includes a four-record node dataset designed to exercise every part of the current feature. Load [`cypress/fixtures/uncertainty_missingness_nodes.csv`](../../cypress/fixtures/uncertainty_missingness_nodes.csv) to follow the examples in this guide.

### CSV Contents

```csv
_id,contact_result,contact_result_status,exposure_date,exposure_date_lower,exposure_date_upper,location,location_status,location_precision,sequence,sequence_quality
case-1,No contact identified,confirmed negative,2026-10-12,2026-10-12,2026-10-12,Atlanta,observed,city,ACGT,pass
case-2,,not collected,,2026-10-12,2026-10-15,Georgia,observed,state,ACGN,warning
case-3,,unknown,,,,,withheld,,,not assessed
case-4,case-9,observed,2026-10-18,,,33.749/-84.388,observed,exact,ACGT,pass
```

### What Triggers the Review

| Dataset columns | Detected base field | What they trigger |
| --- | --- | --- |
| `contact_result` and `contact_result_status` | `contact_result` | Explicit value-state classification, including Confirmed negative, Not collected, Unknown, and Observed. |
| `exposure_date`, `exposure_date_lower`, and `exposure_date_upper` | `exposure_date` | Bounded date ranges and Unknown when the main date is blank. |
| `location`, `location_status`, and `location_precision` | `location` | Observed or Withheld locations and exact, city, or state precision. |
| `sequence` and `sequence_quality` | `sequence` | Pass, warning, and not-assessed sequence-quality metadata. |

These companion columns cause MicrobeTrace to detect four evidence-aware base fields. The `_id` column identifies nodes but does not trigger the uncertainty review by itself.

### Expected Results by Record

- `case-1` has an explicit confirmed-negative contact result.
- `case-2` was not collected and has an exposure date bounded between October 12 and October 15.
- `case-3` has an unknown contact result, a withheld location, and a sequence that was not assessed.
- `case-4` has observed values and an exact location.

### Expected Review Summary

Before Launch, the card should report **4 fields** and **13 observations that need context**. Opening **Review details** should show:

| Result | Expected count | What contributes to it |
| --- | ---: | --- |
| Total field observations | 16 | Four evidence-aware fields across four records. |
| Observed | 9 | Recorded contact, date, location, and sequence values. |
| Confirmed negative | 1 | `case-1` contact result. |
| Not collected | 1 | `case-2` contact result. |
| Unknown | 4 | Blank or explicitly unknown contact, date, and sequence values. |
| Withheld | 1 | `case-3` location. |
| Uncertain or qualified | 8 | Date ranges, location precision, and sequence-quality assessments. |
| Validation issues | 0 | Every status, bound, precision, and quality value is valid. |

The 13 observations needing context combine all non-observed states with observed values that carry a range, broader precision, or quality assessment. An observation is counted once even when it has more than one reason for review.

## Reviewing the File Before Launch

The **Data quality and uncertainty** card appears at the top of Files when MicrobeTrace detects at least one status, range, precision, probability, or quality companion column.

The card shows:

- how many base fields have recognized evidence metadata;
- how many field observations need context because they are missing, uncertain, or invalid; and
- how many validation issues were found.

Select **Review details** to see separate Node evidence and Link evidence summaries. Each summary lists the detected value states, uncertain observations, companion-column mappings, and issue count.

The review does not block Launch. It is intended to help you catch unexpected interpretations before analysis.

## Using the Table View

After Launch, Table adds a generated column named `<field> value state` for each detected base field. For example, `contact_result_status` produces `contact_result value state`.

Use the generated column beside the original value to distinguish cases such as:

- an empty value classified as Unknown;
- an empty value explicitly classified as Not collected;
- a text value paired with Confirmed negative; and
- an observed value carrying a range, precision, probability, or quality description.

The original imported columns remain unchanged. MicrobeTrace stores the normalized interpretation in a separate evidence layer rather than replacing the source data.

## Validation Messages

The review reports an issue when it detects conditions such as:

- a status value it does not recognize;
- an `observed` status with no source value;
- a lower bound greater than the upper bound;
- a probability outside the range from 0 through 1; or
- an unrecognized quality value.

An issue is a prompt to inspect the source row. It does not automatically remove the record or prevent Launch.

## Exporting and Saving

Table exports can include the generated value-state columns alongside the original values. Make the desired columns visible before exporting so downstream users can distinguish missing values from confirmed negatives.

Saving a `.microbetrace` session preserves the normalized evidence layer. When the session is loaded again, the review counts and value states are restored.

## Troubleshooting

### The Review Card Does Not Appear

Check that:

1. the file is classified as a Node or Link file;
2. a companion header ends in `status`, `lower`, `upper`, `precision`, `probability`, or `quality`;
3. the companion header includes the base field name, such as `location_status`; and
4. the file has finished loading and the mapping row is visible.

Columns containing only `source` or `method` metadata do not display the card by themselves. Add a status or another uncertainty companion column when the field needs evidence-state review.

### The Card Is No Longer on Screen

The card belongs to the Files view. After Launch, return to Files through **File > Add Data** to review it again.

### A Negative Result Appears as Observed

Place the negative classification in `<field>_status`. A raw text value such as `No contact identified` is preserved as an observed source value unless the status explicitly says `confirmed negative`, `negative`, or an equivalent recognized token.

## Current Feature Scope

The current implementation provides the shared evidence model, the pre-launch Files review, generated Table columns, table export support, and session persistence. Specialized visual encodings for uncertain dates, approximate map locations, sequence-quality filtering, and probabilistic network links are planned as later epic slices.

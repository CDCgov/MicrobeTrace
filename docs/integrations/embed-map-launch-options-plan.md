# Embed SDK Map Launch Options Plan

## Goal

Extend the partner handoff API with a curated, validated `launch.mapSettings` object so a partner can prepare Map view without manipulating internal `session.style.widgets` keys.

The first supported use case is SIEGA: import node columns containing latitude and longitude, select those fields automatically, open Map when explicitly requested, and render the nodes without manual Map configuration.

The public API must remain deployment-independent. Partners should not need to know internal widget names, call Map component methods, or maintain code that reaches into a MicrobeTrace session object.

## Recommended behavior

1. Add `mapSettings` directly under `launch`; do not put Map-only settings in `globalSettings`.
2. Apply and validate the settings after input fields have been identified and before the requested initial view is launched.
3. Persist the normalized values into the existing Map session widgets so Map controls are populated when the view initializes.
4. Let Map's normal initialization path apply the widget state and perform one coordinate match/draw cycle.
5. Do not implicitly change `defaultView` to `Map` merely because `mapSettings` is present.
   - `defaultView: 'Map'` means open Map immediately with the supplied configuration.
   - Any other default view means store the Map configuration and apply it when the user later opens Map.
6. Reject malformed, contradictory, or unavailable field references with a clear handoff error. Do not silently accept a launch configuration that cannot take effect.
7. Keep the API additive and optional. Existing version 1 handoffs without `mapSettings` retain current behavior.

This separates two decisions that a partner should control explicitly: how Map is configured and which view opens first.

## Proposed public shape

```js
MicrobeTraceEmbed.open({
  partnerId: 'siega',
  files: [{
    name: 'nodes.csv',
    kind: 'node',
    mimeType: 'text/csv',
    contents: nodesCsv
  }],
  launch: {
    datasetName: 'SIEGA cases',
    defaultView: 'Map',
    mapSettings: {
      location: {
        type: 'coordinates',
        latitudeField: 'Latitude',
        longitudeField: 'Longitude'
      },
      background: {
        type: 'vector'
      },
      network: {
        showNodes: true,
        showLinks: true
      },
      nodes: {
        collapse: true,
        autoExpandSelected: true,
        transparency: 0,
        jitter: -2,
        tooltipField: '_id',
        size: 24
      },
      links: {
        transparency: 0,
        tooltipField: 'None'
      }
    }
  }
});
```

Every nested object and property is optional. Omitted properties retain normal MicrobeTrace defaults.

## Location configuration

Use a discriminated `location` object instead of exposing all seven internal field widgets independently. The Map UI asks users to select the most precise available geographic source, and a single public strategy prevents stale lookup fields from overriding a supplied coordinate pair.

Supported forms:

```ts
type EmbedMapLocationV1 =
  | { type: 'none' }
  | { type: 'coordinates'; latitudeField: string; longitudeField: string }
  | { type: 'census-tract'; field: string }
  | { type: 'postal-code'; field: string }
  | { type: 'county'; countyField: string; stateField: string }
  | { type: 'state'; field: string }
  | { type: 'country'; field: string };
```

Applying a location strategy clears the other Map location widgets to `None` before setting the selected strategy:

| Public setting | Internal widget assignment |
| --- | --- |
| `coordinates.latitudeField` | `map-field-lat` |
| `coordinates.longitudeField` | `map-field-lon` |
| `census-tract.field` | `map-field-tract` |
| `postal-code.field` | `map-field-zipcode` |
| `county.countyField` | `map-field-county` |
| `county.stateField` | `map-field-state` |
| `state.field` | `map-field-state` |
| `country.field` | `map-field-country` |

Validation rules:

- Every referenced field must exist in the imported node fields using an exact field-name match.
- Coordinate location requires both latitude and longitude fields.
- Coordinate values are parsed by the existing Map coordinate logic; invalid values leave the affected node without a location.
- County mapping requires `stateField` in version 1. A later contract may relax this for verifiably unambiguous FIPS identifiers.
- The public location strategy is authoritative for the handoff. It clears incompatible lookup selections so latitude/longitude cannot be suppressed by a stale country, state, county, ZIP, or tract widget.
- `type: 'none'` explicitly clears all location mappings.

## Background and administrative layers

Expose a single background mode rather than the current pair of `map-basemap-show` and `map-satellite-show` booleans, which can represent contradictory states.

```ts
type EmbedMapBackgroundV1 =
  | { type: 'vector' }
  | { type: 'satellite' }
  | { type: 'none' }
  | {
      type: 'offline';
      countries?: 'labels-and-borders' | 'borders-only' | 'hidden';
      states?: 'labels-and-borders' | 'borders-only' | 'hidden';
      counties?: 'labels-and-borders' | 'borders-only' | 'hidden';
    };
```

Mapping:

- `vector` enables the built-in OpenFreeMap vector background and disables satellite and offline administrative layers.
- `satellite` enables the built-in satellite tiles and disables vector and offline administrative layers.
- `none` disables online backgrounds and all offline administrative layers.
- `offline` disables online backgrounds and maps each administrative layer to its existing visibility and label widgets.
- Omitted offline layer values retain MicrobeTrace defaults.

Do not accept arbitrary style or tile URLs in a dataset handoff. Remote map sources create CSP, privacy, attribution, availability, and supply-chain concerns. If custom vector providers are required later, configure reviewed providers at deployment or administrator level and expose only a provider identifier through the handoff.

## Network, node, and link options

The initial curated settings should cover every stable Map setting that can be represented without uploading additional map artifacts or initiating an interactive action.

| Public property | Type and validation | Internal widget |
| --- | --- | --- |
| `network.showNodes` | boolean | `map-node-show` |
| `network.showLinks` | boolean | `map-link-show` |
| `nodes.collapse` | boolean | `map-collapsing-on` |
| `nodes.autoExpandSelected` | boolean | `map-auto-expand-selected` |
| `nodes.transparency` | finite number from 0 through 1 | `map-node-transparency` |
| `nodes.jitter` | finite number from -2 through 2 | `map-node-jitter` |
| `nodes.tooltipField` | imported node field, `_id`, or `None` | `map-node-tooltip-variable` |
| `nodes.size` | even integer from 16 through 80 | `map-node-size` |
| `links.transparency` | finite number from 0 through 1 | `map-link-transparency` |
| `links.tooltipField` | imported link field or `None` | `map-link-tooltip-variable` |

Node and link colors, color fields, scales, shapes, selected color, cluster minimum size, and visualization background color already belong to `launch.globalSettings`. Do not duplicate them under `mapSettings`; Map consumes the same global styling state.

## Map controls that should not be scalar launch options yet

The plan covers these controls explicitly so they are not accidentally exposed as arbitrary session state.

### Custom GeoJSON maps

Color, transparency, label field, visibility, and background/overlay mode are meaningful only when a GeoJSON artifact is present. The current handoff does not accept `kind: 'geojson'`.

Defer these settings until the handoff supports a first-class GeoJSON file kind. That follow-up should distinguish at least:

- a location file that joins features to nodes and generates coordinates; and
- a background/overlay file rendered as a custom map.

The future `mapSettings.customMap` object can then reference a handed-off file by name and validate its color, transparency, label property, and display mode. Do not accept a remote GeoJSON URL.

### Floorplan images and boundaries

Image floorplans require binary/image payload support, coordinate bounds, and additional size/content validation. Boundary definitions are session data, not simple widget values. Treat image floorplans and pre-authored boundaries as a separate handoff feature after the basic Map launch contract is stable.

### Manual positioning

Manual positioning is an interactive editing mode and should always start off. Do not launch directly into an active editing mode or select a node for editing on behalf of the partner. Partners that already know positions should send coordinates through the location contract instead.

### Export controls

Filename, image format, dimensions, scale, quality, and the Export action are output workflow state. They do not affect the launched analysis and should remain outside the handoff API.

### Initial center and zoom

The current Map centers on the resolved data. Preserve that behavior for version 1. A later `viewport` option could support `fit-data` and a validated fixed center/zoom, but it should not be mixed into the field-mapping change.

## Validation and normalization

Validation must happen in both trust boundaries:

1. `src/assets/embed/receiver.js` validates and stores only the curated public shape.
2. `EmbedHandoffService` repeats normalization after retrieving browser storage and validates field references against the normalized imported files.

Recommended rules:

- Reject a non-object `mapSettings` or nested section.
- Reject unsupported enum values, non-boolean flags, out-of-range numbers, and missing required properties.
- Reject unknown keys inside `mapSettings` with an actionable error. This avoids a false-success receipt when a self-hosted deployment is too old to understand a newer option.
- Validate node and link field references after file kind and header inference.
- Include normalized `mapSettings` in the handoff receipt.
- Never accept internal widget names or a generic widget dictionary.
- Keep the receiver and Angular normalizers structurally equivalent and cover both with shared test fixtures where practical.

## Application lifecycle

The current launch settings are applied more than once while files are processed. Map settings should have one data-ready application point to avoid drawing against incomplete node data.

Recommended sequence:

1. Receiver validates and stores the normalized payload.
2. `EmbedHandoffService` consumes the payload, normalizes files, and validates referenced fields.
3. File processing creates the final node and link field lists.
4. A dedicated Map launch mapper translates `launch.mapSettings` into session widgets after data processing and before `launchClick` selects the initial view.
5. If Map is newly created, its existing `loadSettings()` path reads the widgets, populates controls, resolves coordinates, draws nodes and links, centers the view, and releases the processing indicator.
6. If a Map instance already exists, call one public refresh method after all widgets are assigned. Do not invoke individual Map change handlers from the handoff service.
7. If Map is not the initial view, leave the settings in the session; Map applies them when opened.

Consider extracting the translation into a pure helper such as `embed-map-launch-settings.ts`. The helper should return widget updates rather than directly depending on the Map component. This makes conflict handling and unit testing much simpler.

## Expected code changes

### Public types and schema

- Extend `src/app/embed/embed-handoff.types.ts` with the optional Map settings interfaces and enums.
- Add `mapSettings?: EmbedMapSettingsV1` to `EmbedLaunchOptionsV1`.
- Keep payload version 1 because this is an optional additive field, consistent with other additive launch options. Revisit the version only if version 1 is intended to be immutable.

### Receiver

- Add equivalent Map enums and normalization functions to `src/assets/embed/receiver.js`.
- Store and return the normalized object in the receipt.
- Add receiver tests for valid settings, invalid combinations, ranges, unknown keys, and older/self-hosted deployment behavior.

### Angular handoff service

- Mirror receiver normalization in `src/app/embed/embed-handoff.service.ts`.
- Extend `validateLaunchFieldSettings` to validate location and tooltip references.
- Add unit tests covering every location strategy and missing-field error.

### Launch application

- Add a pure public-to-widget mapping helper.
- Apply its result once, after data processing and before the initial view is launched.
- Refresh an already-instantiated Map only once after the complete widget update.
- Preserve the current Map initialization behavior for ordinary uploads and saved sessions.

### Documentation and examples

- Document `launch.mapSettings` in `docs/integrations/partner-embed-integration.md`.
- Add the SIEGA coordinate example to the integration guide and partner demo.
- State clearly that `mapSettings` does not imply `defaultView: 'Map'`.
- Document that official production and self-hosted deployments support only the launch options implemented in their deployed version.

## Test plan

### Unit and security tests

- Receiver accepts every supported Map section and preserves normalized values.
- Angular normalization produces the same shape as the receiver.
- Unknown properties and invalid enum values fail with clear messages.
- Latitude without longitude, longitude without latitude, and missing coordinate fields fail.
- Every location strategy maps to the expected widget updates and clears incompatible location widgets.
- Node and link tooltip fields are checked against the correct field collection.
- Transparency, jitter, and size boundary values are accepted; out-of-range values fail.
- Contradictory background combinations cannot be represented.
- Arbitrary widget keys and remote map URLs remain rejected.

### Cypress regression coverage

Add a targeted partner-handoff Map spec that verifies:

1. A node CSV with latitude and longitude plus `defaultView: 'Map'` opens Map.
2. Nodes render at the supplied coordinates without manual selection.
3. Geospatial Settings displays the supplied field names.
4. The requested background, layers, node options, and link options are reflected in controls and rendered state.
5. The handoff query value is removed and the one-time record is deleted.
6. With `defaultView: 'Table'`, Table opens first; opening Map later applies the same prepared configuration.
7. A missing field produces a visible handoff error and does not partially launch.
8. An older or unsupported option produces a clear error rather than appearing to succeed.

After browser verification, run the targeted Cypress spec and the existing embed security/unit suites.

## Rollout

1. Implement and test the coordinate location strategy first.
2. Add the remaining stable scalar Map options using the same nested schema.
3. Update the SDK guide and demo with a complete example.
4. Deploy the receiver, SDK, and Angular application together so schema and application behavior remain aligned.
5. Verify the live production artifacts before onboarding a partner.
6. Add the partner's exact staging and production origins to the official allowlist.
7. Have the partner test against official production using the official SDK with `target` omitted.
8. Treat GeoJSON handoff, floorplans, fixed viewport, and administrator-approved custom basemap providers as separate follow-up work.

## Acceptance criteria for the SIEGA use case

- SIEGA can send `Latitude` and `Longitude` field names through the documented public API.
- The official deployment validates that both fields exist.
- With `defaultView: 'Map'`, the first Map render uses those columns and displays located nodes without manual interaction.
- The Latitude and Longitude controls show the supplied fields.
- No lookup field silently overrides the supplied coordinate pair.
- The same payload fails clearly on an older self-hosted version that does not support `mapSettings`.
- SIEGA can continue testing a self-hosted build, but receives the new behavior only after updating that build to a release containing the feature.

# MAAGE to MicrobeTrace Embed SDK Meeting Kit

## Current review status

- **First external partner:** Yes. The checked-in allowlist contains only local development origins and MAAGE as a production partner.
- **Technical configuration:** Added on October 22, 2026 in commit `38967a39` for the exact origin `https://www.maage-brc.org`.
- **Identity and affiliation evidence:** MAAGE's public website identifies the Illinois Department of Public Health, Argonne National Laboratory, and the University of Illinois as collaborators and states that the project is supported by a CDC/HHS financial assistance award to IDPH. The MAAGE GitHub organization is verified as controlling `maage-brc.org` and `www.maage-brc.org`.
- **Formal vetting status:** **Pending documented approval.** Public identity, funding, and an exact-origin allowlist entry are not substitutes for privacy, security, data-owner, and system-owner review. Do not represent MAAGE as fully vetted until the approval record in `partner-embed-vetting.md` is complete.
- **Deployment recommendation:** Keep MAAGE production enablement gated until the parties confirm the exact origin, authorized payload, export controls, audit plan, incident contacts, acceptance-test evidence, and required approvers in writing.

## Direct response to release review

The Embed SDK handoff is primarily one-way, from MAAGE into the MicrobeTrace web application in the same user's browser. MAAGE sends only the files the user selected for export, optional dataset/source labels, and allowlisted launch settings. The SDK does not send MicrobeTrace datasets back to MAAGE, request MAAGE APIs, or transfer MAAGE cookies, login state, roles, or API credentials.

MicrobeTrace does send protocol control messages back to the MAAGE opener: a ready signal and, after validation, a receipt containing the partner ID, one-time handoff ID, timestamps, launch settings, and file name/size/type summaries. The receipt does not contain file contents or row-level data.

The handoff implementation does not upload the payload to a MicrobeTrace backend. The receiver validates it and stores it temporarily under the MicrobeTrace browser origin, with a default 15-minute lifetime. The application consumes the record once and removes it after success or error. This limits the transport surface, but the payload is still sensitive browser-resident data and must be authorized and minimized by MAAGE before transfer.

MicrobeTrace is a client-side application for this workflow: it has no application database that receives or centrally retains the MAAGE payload. After import, analysis state remains local to that user's browser unless the user deliberately downloads, saves, shares, or otherwise exports it. Accordingly, the release should not be described as creating a new MicrobeTrace data repository or server-to-server feed. It does create a new authorized browser-origin handoff, so local-device, trusted-origin, overbroad-export, and user-disclosure risks still require review.

## Recommended outcome

Replace MAAGE's hosted MicrobeTrace fork with an **Open in MicrobeTrace** export action in MAAGE. MAAGE should load the SDK from the MicrobeTrace production deployment and omit the optional `target` setting. MicrobeTrace then owns application updates while MAAGE keeps responsibility for user authentication, export authorization, data selection, and audit logging.

This SDK does not place MicrobeTrace in an iframe. It opens a MicrobeTrace-owned popup or tab, transfers an approved dataset with `postMessage`, stores it temporarily in that browser on the MicrobeTrace origin, and launches it in the production application.

## Proposed production configuration

- MicrobeTrace deployment: `https://microbetrace.cdc.gov/MicrobeTrace/`
- SDK: `https://microbetrace.cdc.gov/MicrobeTrace/assets/embed/microbetrace-embed.js`
- Proposed partner ID: `maage`
- Confirmed MAAGE production origin: `https://www.maage-brc.org`
- Proposed allowlist entry:

```json
"maage": {
  "origins": [
    "https://www.maage-brc.org"
  ]
}
```

The allowlist accepts exact origins only. Do not add a path, wildcard, query string, trailing slash, or credentials. Add a staging origin only if MAAGE supplies the exact staging scheme, hostname, and port. Do not add `https://maage-brc.org` unless the application actually runs there after navigation rather than redirecting to `www`.

An origin is a security boundary, not an application path. Adding `https://www.maage-brc.org` authorizes code on every path at that origin to request a `maage` handoff. If applications with different owners or data-export rights share the origin, consider a dedicated integration subdomain.

## Handoff sequence

1. MAAGE authenticates the user and authorizes export of the selected dataset.
2. MAAGE builds one or more supported files in the browser from the authorized export.
3. A direct user click calls `MicrobeTraceEmbed.open(...)`.
4. The SDK opens the MicrobeTrace receiver with the proposed `partnerId` and a one-time nonce.
5. The SDK and receiver validate the popup window, exact origins, partner ID, and nonce.
6. The receiver validates the file schema, type, count, byte limits, metadata, and launch settings.
7. The receiver stores a short-lived handoff in browser storage on the MicrobeTrace origin.
8. The popup navigates to MicrobeTrace with a `#handoff=<id>` fragment.
9. MicrobeTrace validates and imports the files, then deletes the handoff record.

No broad CORS permission or partner API access is required. The integration transfers files already selected and authorized by MAAGE. It does not pass MAAGE cookies, login state, roles, or API credentials to MicrobeTrace.

## MAAGE implementation pattern

Load the production SDK with a normal script tag:

```html
<script src="https://microbetrace.cdc.gov/MicrobeTrace/assets/embed/microbetrace-embed.js"></script>
```

Call it from a real click or tap after the files are ready:

```html
<button id="open-in-microbetrace" type="button">
  Open selected data in MicrobeTrace
</button>

<script>
  const button = document.getElementById('open-in-microbetrace');

  // These values must come from MAAGE's authorization-checked export path.
  // Prepare them before the final click so the popup is not blocked while
  // waiting for an asynchronous API request.
  const approvedExport = {
    datasetName: 'MAAGE outbreak investigation',
    nodesCsv: 'id,collection_date,location\nA,2026-10-01,IL\nB,2026-10-03,IL\n',
    linksCsv: 'source,target,distance\nA,B,4\n'
  };

  button.addEventListener('click', async () => {
    button.disabled = true;

    try {
      await window.MicrobeTraceEmbed.open({
        partnerId: 'maage',
        files: [
          {
            name: 'nodes.csv',
            kind: 'node',
            mimeType: 'text/csv',
            contents: approvedExport.nodesCsv
          },
          {
            name: 'links.csv',
            kind: 'link',
            mimeType: 'text/csv',
            contents: approvedExport.linksCsv
          }
        ],
        metadata: {
          datasetName: approvedExport.datasetName,
          sourceApp: 'MAAGE'
        },
        launch: {
          datasetName: approvedExport.datasetName,
          defaultView: '2D Network',
          distanceMetric: 'snps',
          linkThreshold: 16,
          globalSettings: {
            nodeColorBy: 'location',
            linkColorBy: 'distance'
          }
        }
      });
    } catch (error) {
      // Show a user-safe message. Do not log payload contents or full
      // handoff URLs to telemetry or support tools.
      console.error('MicrobeTrace handoff failed:', error.message);
      button.disabled = false;
    }
  });
</script>
```

For a server-generated export, use a two-step interaction:

1. **Prepare for MicrobeTrace** calls a server-side endpoint that checks the user's export rights and returns the approved files.
2. **Open in MicrobeTrace** becomes enabled and immediately calls the SDK from a new user click.

Do not `await fetch(...)` and then call the SDK from the same click handler. The delay can cause the browser to block the popup.

Do not copy the SDK to MAAGE unless its security or release policy requires self-hosting. A self-hosted copy needs an explicitly reviewed `allowedTargetOrigins: ['https://microbetrace.cdc.gov']` setting and gives MAAGE a new SDK update responsibility.

## Choosing the MAAGE payload

MicrobeTrace accepts node lists, link lists, distance matrices, FASTA, Newick, and Auspice JSON through this handoff. It rejects full MicrobeTrace session objects, HTML/SVG/script-like files, ZIP files, and arbitrary untyped binary data.

Recommended MAAGE mappings:

| MAAGE result | MicrobeTrace payload | Notes |
| --- | --- | --- |
| cgMLST or SNP pairwise distances | Link list or distance matrix, plus node metadata | Keep sample IDs identical in every file. Use numeric distance values and choose `snps` when appropriate. |
| Phylogenetic tree result | Newick plus node metadata | Tree tip labels must match node IDs. Set `defaultView: 'Phylogenetic Tree'` if desired. |
| Sequence collection | FASTA plus node metadata | FASTA headers must match node IDs. Treat sequences as potentially sensitive. |
| Existing network | Node CSV plus link CSV | Prefer conventional `id`, `source`, `target`, and `distance` headers. |
| Auspice result | Auspice JSON | The JSON must contain the expected `meta` and `tree` structure. |

If MAAGE uses unusual column names, set `kind` and `options.field1`, `options.field2`, and `options.field3` explicitly. Do not rely on auto-detection for the first production integration.

Current default limits:

- Maximum 10 files
- Maximum 20 MB per file
- Maximum 50 MB total
- Handoff lifetime 15 minutes

Confirm MAAGE's largest realistic dataset before launch. A payload within the byte limits can still be too expensive for a user's browser to analyze comfortably.

## Security and privacy responsibilities

### MAAGE owns

- Authenticating the MAAGE user.
- Authorizing export at the row, field, sequence, identifier, and dataset level.
- Building the payload from an authorization-checked export path.
- Showing a clear export action that names MicrobeTrace and the selected dataset.
- Excluding cookies, bearer tokens, API keys, CSRF tokens, signed URLs, internal headers, and hidden fields the user cannot export.
- Auditing user ID, application ID, dataset ID, time, target, file count, and approximate size without logging file contents or full handoff URLs.
- Maintaining partner-side XSS, dependency, CSP, clickjacking, and managed-device controls.

### MicrobeTrace owns

- Exact-origin and `partnerId` validation.
- One-time nonce and receiver-window validation.
- Payload kind, schema, size, metadata, and launch-option validation.
- Short-lived browser storage and one-time cleanup.
- Import validation and safe rendering/export behavior.
- Receiver security headers and deployment verification.

### Important residual risks

- An authorized user can still copy or share data they are allowed to view.
- Malicious code on an allowlisted MAAGE origin can export data available to that page.
- Browser extensions, malware, local administrators, or a compromised device can inspect browser-resident data.
- The handoff reference can leak through screenshots, copied URLs, browser history, or support workflows.
- MicrobeTrace cannot enforce MAAGE's downstream-use policy after export.

## Browser and header checks

- The final SDK call must be caused by a direct user gesture.
- MAAGE's CSP must permit the MicrobeTrace SDK in `script-src` when loading it from production.
- Do not use a `Cross-Origin-Opener-Policy` configuration that severs `window.opener`; the handshake intentionally uses the opener relationship. Test the final MAAGE and MicrobeTrace response headers together.
- The MicrobeTrace receiver should return restrictive CSP, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, framing denial, `nosniff`, and HSTS on HTTPS.
- The receiver must open as a popup or new tab. It refuses to run in an iframe.
- Modern Web Crypto support is required.

## MicrobeTrace onboarding and deployment checklist

1. Obtain MAAGE's exact production and staging origins in writing.
2. Agree on a stable `partnerId`, proposed as `maage`.
3. Decide whether the whole `https://www.maage-brc.org` origin is the intended trust boundary.
4. Review a sanitized example payload and the largest expected payload.
5. Agree on partner-specific limits if the defaults are too broad.
6. Add the exact origin or origins to `src/assets/embed/partner-allowlist.json`.
7. Run `npm run verify:embed-security`.
8. Run `npm run test:embed-security` or, where child-process execution is restricted, `node scripts/embed-security.test.js`.
9. Build and deploy MicrobeTrace so the allowlist, SDK, receiver, and application remain version-aligned.
10. Verify the live allowlist and receiver headers after every proxy, gateway, CDN, or WAF.
11. Run a real-browser success test from MAAGE and the denial tests below.

## Joint acceptance tests

Success path:

- Authorized user selects a small sanitized dataset.
- The button opens MicrobeTrace production.
- IDs, fields, distances, and expected record counts match.
- The requested initial view and settings apply.
- The handoff record is consumed once and removed.

Required denial and failure paths:

- Signed-out user cannot prepare an export.
- Signed-in user without export permission cannot prepare an export.
- Partial-access user cannot export hidden or unauthorized records.
- Wrong `partnerId` or non-allowlisted origin fails.
- Popup-blocked flow shows a useful recovery message.
- Unsupported browser fails closed.
- Oversized, unsupported, or script-like payload fails.
- Missing requested field fails instead of silently changing settings.
- Replaying an already consumed or expired handoff fails.
- Logs and analytics do not contain payloads, handoff URLs, or secret values.

## Meeting agenda

1. Confirm the goal: retire the full MAAGE fork and hand off approved datasets to MicrobeTrace production.
2. Walk through the popup handoff and clarify that this is a data export, not delegated login or an iframe embed.
3. Identify the MAAGE workflow and exact payload files.
4. Confirm sample-ID consistency and default launch view/settings.
5. Confirm production and staging origins and whether origin-wide trust is acceptable.
6. Review data classification, export permissions, audit requirements, and browser/device policy.
7. Check expected and worst-case file sizes.
8. Review CSP, COOP, popup, and SDK-hosting requirements.
9. Assign owners for MAAGE implementation, MicrobeTrace allowlisting/deployment, and joint validation.
10. Agree on a sanitized sample, staging test date, and production acceptance evidence.

## Questions to ask MAAGE

- Which exact page and user action should offer **Open in MicrobeTrace**?
- Which authenticated roles may export, and can permissions vary by row, field, sequence, or workspace?
- What files does the current MAAGE fork receive today?
- Are the identifiers consistent across metadata, trees, sequences, matrices, and edges?
- What are typical and worst-case file counts and sizes?
- Which MicrobeTrace view, metric, threshold, colors, and field mappings should open by default?
- What are the exact production and staging origins?
- Do any unrelated or lower-trust applications share `https://www.maage-brc.org`?
- Does MAAGE set CSP or Cross-Origin-Opener-Policy headers that affect external scripts or `window.opener`?
- Does governance allow loading a CDC-hosted script, or require SRI, review, or self-hosting?
- What audit event must MAAGE record, and what values must stay out of logs?
- Can the team provide a sanitized representative dataset for joint testing?

## Decision record for the meeting

Capture these before closing the call:

- Partner ID:
- Production origin:
- Staging origin:
- MAAGE workflow/page:
- Payload file types and column mappings:
- Expected and maximum size:
- Default MicrobeTrace view/settings:
- Export authorization owner:
- Audit owner:
- MAAGE implementation owner:
- MicrobeTrace allowlist/deployment owner:
- Sanitized test fixture owner and delivery date:
- Staging test date:
- Production readiness evidence and approvers:


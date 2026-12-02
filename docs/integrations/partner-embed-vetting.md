# External Embed Partner Vetting and Production Approval

## Purpose

An entry in `partner-allowlist.json` is a technical trust decision: code served from that exact browser origin may initiate a dataset handoff into MicrobeTrace. It is not evidence that the organization, its users, or every dataset has been approved. Complete this review before enabling a new external partner in production.

## Required evidence

### 1. Partner identity and ownership

- Legal or governmental organization name and accountable sponsor.
- Business, security, privacy, and incident-response contacts.
- Evidence that the organization controls every requested production and staging origin.
- Description of other applications that share each origin and whether they have the same trust level and export rights.
- Funding or collaboration claims verified from authoritative sources, without treating funding as security approval or endorsement.

### 2. Data and direction

- Sanitized representative payload and a field-level data inventory.
- Classification of identifiers, sequences, clinical, demographic, geographic, and other sensitive fields.
- Confirmation that the handoff is permitted for the source system, user role, dataset, purpose, and MicrobeTrace deployment.
- Typical and maximum file count and byte size.
- Explicit statement of each direction of transfer, including control metadata and receipts.

For the current SDK, dataset contents flow from the partner page to the MicrobeTrace receiver. The SDK does not export MicrobeTrace dataset contents to the partner. The receiver returns only protocol messages and a receipt with partner ID, handoff ID, timestamps, launch settings, and file name/size/type summaries.

The handoff has no payload-upload endpoint and MicrobeTrace has no application database that centrally receives or retains the partner dataset. The receiver temporarily writes the payload to browser storage under the MicrobeTrace origin; the application consumes it once and deletes the handoff record. Subsequent analysis remains local to the user's browser unless the user deliberately saves, downloads, shares, or otherwise exports it.

This substantially reduces central-system breach, server-log, database-retention, and server-to-server integration risk. It does not eliminate risk: partner code can export too much data, malicious code on a trusted origin can access browser-visible data, browser extensions or a compromised/shared device can expose local state, and an authorized user can disclose data after import.

### 3. Partner controls

- Authentication and server-side or centrally reviewed export authorization.
- Row-, field-, sequence-, and dataset-level filtering before serialization.
- A clear user action naming MicrobeTrace and the selected dataset.
- Audit events that record user, dataset, time, destination, file count, and approximate size without payload contents, secrets, or full handoff URLs.
- XSS, dependency, CSP, clickjacking, browser/device, and secret-management controls.
- Incident notification, origin-compromise response, and a named owner who can request immediate allowlist revocation.

### 4. MicrobeTrace controls and verification

- Exact HTTPS origins only; no wildcards, paths, query strings, fragments, credentials, or shared low-trust origins.
- Stable partner ID that is treated as an identifier, not a secret or authorization token.
- Reviewed partner-specific file, byte, and lifetime limits.
- Successful `npm run verify:embed-security` and `npm run test:embed-security` results for the release candidate.
- Verification of the deployed SDK, allowlist, receiver security headers, and application version after all proxies, gateways, CDNs, and WAFs.
- Joint success, unauthorized-user, partial-access, wrong-origin, wrong-partner, unsupported-file, oversized-payload, replay, expiry, popup-blocked, and logging/telemetry tests.

## Production approval record

Do not mark the partner vetted or production-ready until every required item has an owner, evidence link, and approval date.

| Decision item | Owner | Evidence | Status/date |
| --- | --- | --- | --- |
| Partner identity and exact origins | Partner sponsor |  |  |
| Data inventory and classification | Data owner/privacy |  |  |
| Export authorization and user consent | Partner application owner |  |  |
| Audit and incident-response plan | Partner security owner |  |  |
| MicrobeTrace threat/control review | MicrobeTrace security owner |  |  |
| Sanitized and worst-case acceptance tests | Joint test owners |  |  |
| Privacy approval | Privacy approver |  |  |
| System/security approval | System/security approver |  |  |
| Production release approval | Release authority |  |  |

## Deployment gate

- **Pending:** The partner entry may be developed and tested outside production, but it must not be enabled in production.
- **Approved:** All required evidence and approvals are recorded; deploy the reviewed origin, limits, SDK, receiver, and application together.
- **Suspended/revoked:** Remove the production origin from the allowlist and redeploy when an origin, authorization, privacy, or incident-response control is no longer trustworthy.

Re-review a partner when its origin, ownership, data fields, authorization model, limits, SDK hosting, MicrobeTrace target, or material security controls change.

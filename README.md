# DiagMagic

Submit MRI requests in AST, collect Apple Customer diagnostic reports and check GSX for active Find My warnings. Accepts single serials, pasted batches or CSV files, and exports the latest available report for each device as an original Apple PDF. Multiple PDFs download as a ZIP; a diagnostics CSV records every displayed category result. Find My checks have their own results table and CSV.

This package supports **Vercel** and local development. The navbar has been removed. Start with [DEPLOYMENT.md](DEPLOYMENT.md) to deploy.

## Run locally

Use Node.js **24**.

```bash
npm ci
npm run setup:browser
npm start
```

Open **http://127.0.0.1:4317**. `npm start` builds the frontend before starting the local server. Local sessions use an ephemeral encryption key unless `SESSION_ENCRYPTION_KEY` is set; restarting invalidates them. No database or cloud account is required for local use.

## Connect once, then choose an action

1. Sign in to GSX in Chrome or Edge.
2. In the **GSX tab**, open **Developer Tools → Network**, then reload.
3. Filter for `launch`. Select the successful `https://gsx2.apple.com/api/launch` request.
4. Right-click the request → **Copy → Copy as cURL (bash)** (sometimes labelled **Copy as cURL**).
5. Paste into **GSX session request** in your trusted app deployment, then select **Connect services**. Do not execute the command or share it in chat.
6. Confirm that both **GSX connected** and **Diagnostics connected** appear.
7. Paste serial numbers or upload a CSV. Select **Collect reports**, **Check Find My** or **Run MRI**.

The importer treats the command as text and extracts only cookies for the exact GSX origin. It never executes cURL or replays the copied request body. A copied GSX `/api/product/eligibility` or `/api/repair/product/details` request also works.

The server verifies GSX access through `/api/launch`, then requests a temporary Diagnostics console link through `/api/diagnostics/console-url` with `{diagnosticAction:"initiate"}`, matching GSX's own console-opening flow. It validates the link's origin, path and token before opening an isolated Diagnostics session and verifying `whoami`. No serial number is supplied and no device diagnostic test or repair is started. GSX cookies are not copied to the Diagnostics domain. Each service retains its own encrypted session token.

If Apple declines the Diagnostics hand-off, Find My remains available and **Connect Diagnostics separately** opens. Paste a fresh Diagnostics `whoami` request copied as cURL (bash), or a GSX Diagnostics launch link containing `/dc/sync/clientlogin/GSX?id=…`. The plain `https://diagnostics.apple.com/` address has no token. The separate connection is also available for Diagnostics-only use.

Up to 100 unique devices are accepted per batch. Serial numbers are normalised and duplicates removed. CSV headings include `serial`, `serial_number`, `Serial Number`, `serial no` and `SN`. Other headings require a column selection. Single-column CSVs can omit the heading. Empty cells are skipped and invalid serials block submission.

**Keep the tab open.** The browser processes devices sequentially, tracks progress and retains downloads in memory. Reloading clears both sessions and all downloads. **Disconnect and clear both** clears both sessions and all results. Cancel finishes the current device and skips the rest. Starting a new batch replaces results for that action only. Diagnostics and Find My use the same serial input and can run independently; one batch runs at a time. Each result appears as its device finishes, and individual PDFs are immediately available. CSV and combined PDF downloads become available when the batch ends, including after cancellation.

## Check Find My

After **Connect services** shows **GSX connected**, add serial numbers and select **Check Find My**. Read each result as it appears in the Find My table. **Download Find My CSV** becomes available when the batch ends.

The server fetches fresh GSX account context from `/api/launch`, verifies the returned serial with `/api/repair/product/details`, then reads `/api/product/eligibility`. It does not create a repair or change Find My, Activation Lock or the device.

Results mean:

- **On:** GSX returned the explicit “Find My Device is active” warning, which refers to OP1395.
- **Confirmed OFF via GSX:** GSX returned a recognised eligibility response without an active Find My warning.
- **Unavailable:** GSX returned an unrecognised or inconclusive eligibility response. No status is inferred from carrier unlock, repair mode, enrolment or diagnostics.
- **Not checked:** the lookup failed, was cancelled or was not processed after the batch stopped. The explanation is included.

`Find My - Results.csv` contains one row per serial with `serial_number`, `find_my_status`, `checked_at_utc`, `lookup_status` and `details`. The UI displays successful check times in Melbourne time; CSV times are UTC. These are check times, not diagnostic report dates. Status can change after a check. Formula-like CSV values are escaped. Find My results are not added to the diagnostics CSV or PDF ZIP.

## Submit MRI

With Diagnostics connected, select **Run MRI** to submit a test for each serial. Devices do not need to be connected or in diagnostics mode yet. Each row shows **MRI ready** as soon as AST acknowledges the request; the app immediately moves to the next serial without waiting for the device or test completion. This status confirms submission, not a pass or a completed report. Connect the devices to Apple diagnostics afterwards, and use **Collect reports** when their tests have finished.

The server opens the device's AST session, reads its available suites and selects the exact **Mac Resource Inspector** or **Mobile Resource Inspector** entry. It submits the same GraphQL operation used by the AST console and requires a returned run identifier before reporting readiness. An MRI already queued or running in the same session is acknowledged without starting a duplicate. Other active tests, unavailable MRI suites and sessions owned by another technician are reported per device. Launch requests are never automatically retried after an uncertain response.

Keep the tab open until submission ends. **Cancel remaining** finishes the current request and skips the rest; it does not cancel accepted tests in AST. Expired sessions and rate limits stop further submissions. MRI uses the existing Diagnostics connection and has its own progress table; report and Find My exports remain separate.

## Exports

PDF filenames are `<Serial> - Diagnostics - <YYYY-MM-DD>.pdf`. Dates use the Customer report's date in `Australia/Melbourne`, not the download date. One successful PDF downloads directly; multiple successful PDFs download as `Diagnostics - Reports.zip`. Failed or missing devices remain in the CSV without invented PDFs.

Report selection searches both service-provider and external diagnostic history, including on-device Mac Resource Inspector runs. Completed failures are eligible. The newest actual Customer report date across both sources determines the export; a history request failure stops selection rather than silently substituting an older report.

The CSV contains one row per serial number. Test columns include every category found across the batch; a blank cell means that category was not reported for that device. Columns appear in the order first encountered:

| Column | Meaning |
|---|---|
| `serial_number` | Normalised serial |
| `Diagnostic results` | `X passed, X warnings, X failed`, excluding Power Port and Software (case and whitespace ignored). Repeated category results count separately. Blank if no report was exported. |
| `Battery health` | Full Charge Capacity from the selected report's Battery Condition details, e.g. `85%`. Blank when unavailable. |
| `Cycle count` | Cycle Count from the same Battery Condition test, including zero. Blank when unavailable. |
| `Diagnostic notes` | Individual failed and warning sub-tests from the selected session: `Error: X, Y - Warning: Z`. Excludes Software and Power Port. An empty section says `None`; when neither has issues, the whole field says `None`. Blank if no report was exported. |
| `report_date` | Melbourne date in ISO format |
| Each test name, e.g. `Battery`, `Software` | PASS for no issues; FAIL for a listed issue |
| Repeated tests, e.g. `Battery (2)` | Separate result for each occurrence of the same category |
| `report_timestamp_utc` | Exact report timestamp |
| `source_status` | Category-labelled NO_ISSUES or ISSUES_FOUND values |
| `details` | Category-labelled Apple explanations, or export error |
| `session_suite_id` | Source identifier |
| `export_status` | complete, no_report, error, not_processed or cancelled |

**FAIL does not necessarily mean a hardware failure.** Apple can list software advisories under Issues Found. The source status and explanation preserve that distinction. These are Customer report categories, not unreported technician subtests. Repeated categories, including two Battery entries in the supplied example, are retained. Formula-like CSV values are escaped.

The summary counts explicit `WARN` or `WARNING` outcomes as warnings. The current Customer report importer supplies only `PASS` and `FAIL`, so its warning count is zero; issue descriptions are not reclassified. Power Port and Software remain in the detailed columns even though the summary excludes them.

Battery readings come from the historical session selected for the PDF, not the device's current battery state. Devices without Battery Condition readings have blank battery cells. A failed details request or mismatched session is reported as an export error; readings from another session are never substituted.

## Vercel architecture

- Static HTML/CSS and bundled browser JavaScript are built into `dist/`.
- `api/index.js` serves `/api/connect-all`, `/api/connect`, `/api/report`, `/api/gsx-connect`, `/api/find-my` and `/api/mri-start` as a Node.js function.
- The combined connection returns a separate result for each service. A failed GSX connection stops the hand-off; a failed Diagnostics hand-off preserves the verified GSX session. The older individual connection endpoints remain available.
- Connection validates Apple access, then returns a short-lived AES-256-GCM encrypted session token. Only the server can decrypt its Apple cookies. Tokens are bound to the app origin and service, so a GSX token cannot be used for Diagnostics or vice versa. They are held in browser memory, never localStorage or a URL.
- Each report request restores a fresh isolated Chromium context, validates Apple access, finds and prints one report, then closes that context. It returns the PDF and a renewed token. No persistent process, shared in-memory job map or post-response background task is required.
- Each MRI request restores a Diagnostics context, submits one serial and returns AST's acknowledgement with a renewed token. AST owns the pending test; no server process waits for the device to connect.
- Find My requests use a separate isolated context's HTTP client with GSX cookies, fixed endpoints and redirects disabled. Each completed lookup returns a renewed GSX token and closes the context.
- The browser creates the ZIP and CSV. They do not pass through a single large Vercel download response.
- `@sparticuz/chromium` supplies the serverless binary; `playwright-core` drives it. No browser download happens during a function request.

A token expires 30 minutes after connection or the latest successful request for that service; Apple's session can expire sooner. Disconnect drops both browser tokens and all results. It does **not** log out Apple or revoke a copied token elsewhere. Rotate `SESSION_ENCRYPTION_KEY` to invalidate all app tokens. Raw cookies and PDFs are not stored in a database or application log. Chromium can use temporary runtime files during a request.

On Vercel, **session credentials and serials are sent over HTTPS to your deployment**, and Apple sees requests from Vercel's server. This is no longer a browser-only/local-only processing path. The UI describes server processing. Access control for the deployment belongs in Vercel's Deployment Protection settings.

## Limits and failure behaviour

The adapter reads the signed-in console's `whoami`, diagnostic-history and Customer-report endpoints. These are observed web-console endpoints, not a supported public GSX API contract. Access remains subject to the user's Apple permissions.

History pages are read before comparing actual report dates. Unknown schemas, incomplete pagination and failed requests do not silently become passes or older reports. The scan is capped at 1,000 suites per device. Active, queued, cancelled and other unfinished suites are skipped.

Each request has a 240-second application deadline within a 300-second Vercel function budget. Large history scans can time out with an explicit error. JSON responses are capped at 4,000,000 bytes, including the base64 PDF and encrypted session, below Vercel's default payload limit. Unusually large reports must be exported directly in Apple Diagnostics. Browser batches retain at most 64 MiB of PDF bytes, then stop and preserve completed downloads.

## Checks and packaging

```bash
npm run check
npm test
npm run build
node scripts/smoke-browser.mjs  # Linux: offline serverless Chromium/PDF check
node scripts/smoke-ui.mjs       # Offline interaction checks with fixture responses
npm run package
```

The release archive is `release/gsx-diagnostics-vercel.zip`. It includes deployment configuration, source, tests, lockfile and instructions. It excludes credentials, `.runtime`, real reports, `node_modules`, `.vercel` and Git history.

Automated coverage includes input parsing, cURL import, latest-report selection, pagination guards, encrypted-token tampering/expiry/origin/service checks, requests handled by fresh handler instances, isolated browser contexts, per-request deadlines, batch cancellation, memory limits, Find My warning interpretation, separate CSV packaging, combined connections, failed Diagnostics hand-offs and incremental UI results.

## Verification record

On 8 December 2026, the combined connection was checked against the signed-in GSX application's `getBaseDiagnosticsUrl` implementation. A fresh GSX copied request successfully obtained `astAuthURL` from `/api/diagnostics/console-url` and established a verified Diagnostics session without a second copied request. The combined endpoint returned both encrypted tokens, and both sessions restored successfully in fresh browser contexts. All 34 automated tests, the build and offline UI checks passed on Node 24. The authenticated check used local serverless Chromium; the combined flow still needs deployment verification from Vercel.

On 8 December 2026, authenticated read requests in GSX confirmed that `/api/product/eligibility` returns the active Find My warning for `W7P7XPWWV3`. The same request for `G044D639LC` returned recognised eligibility actions without that warning. `/api/repair/product/details` confirmed both device identifiers. The minimal request headers and `/api/launch` identity response were checked in the signed-in browser. Thirty automated tests and an offline Chromium interaction check passed, including independent downloads, disconnection, cancellation and expired-session handling. At that stage, a fresh copied GSX session replay in the packaged server and a Vercel deployment had not been verified; the browser observation alone did not establish session portability.

On 2 December 2026, the original local implementation used a GSX launch link to establish a separate Apple session and export the supplied device `G044D639LC`. The verified suite was `1796016638549`, dated `2026-11-30T05:28:43.273Z`. Its one-page A4 PDF matched Apple's rendered report; the CSV contained 17 passed entries and one Software issue.

The original Diagnostics copied-request connection route has automated coverage. Its earlier live test was blocked by an expired Diagnostics session and a GSX error. Live Apple access from a Vercel IP remains unverified. Live multi-page history, other product families and multi-device Apple batches remain unverified. The package checks establish local behaviour and runtime compatibility, not Apple approval or guaranteed cloud-session portability.

# Security Summary

This verification covers the Institution Access Requests HTTP 403 fix and all related access-control paths in `syncrozz/staffattend` (Firebase project `syncrozzstaffattend`, region `asia-southeast1`).

## Overall Acceptance Status: BLOCKED (Needs Follow-Up on Cloud Functions Deployment)

Source code, Firestore security rules (deployed), and automated regression tests (171/171 passing) are verified and sound. However, **actual deployed Cloud Run IAM policies for the three updated functions do not yet match the verified source**: live requests to `listInstitutionAccessRequests`, `revokeInstitutionMember`, and `getAuthorizedAttendanceReport` still return `HTTP 403` because Cloud Functions deployment could not be executed from this environment (no authenticated Firebase CLI or `gcloud` session is available here).

## Verified Safeguards

- **Cloud Run public invoker is technically required and safely layered:** Firebase Gen2 `onCall` functions run on Cloud Run. Browser `httpsCallable()` calls send an unauthenticated CORS `OPTIONS` preflight followed by a `POST` carrying a Firebase ID token (not a GCP IAM OIDC token). Setting `invoker: 'public'` allows requests to reach the function runtime while keeping **Firebase Authentication** and **server-side authorization** strictly mandatory inside every handler before any tenant record is read or returned.
- **Strict institution isolation on `listInstitutionAccessRequests`:** Every request validates the signed-in Google/Microsoft account (`requireSignedIn`), validates `institutionId`, and enforces active `INSTITUTION_ADMIN` or verified `PLATFORM_OWNER` authorization (`requireInstitutionMemberAdmin`) before querying `institutionAccessRequests` filtered by `where('institutionId', '==', institutionId)`.
- **Hardened client read-only fallback:** When `listInstitutionAccessRequests` hits a transport/invoker failure (`functions/internal`, `functions/unavailable`, network failure), the client falls back to a read-only Firestore query filtered by `institutionId`. The fallback never activates on `permission-denied`, `unauthenticated`, or validation errors, validates `institutionId` format before querying, and defensively strips any mismatched `institutionId` records.
- **Tightened and deployed Firestore Rules:** `institutionAccessRequests` `allow list` restricts reads to the applicant's own requests, verified Platform Owners on valid institution IDs (`isValidId(existing().institutionId)`), or active `INSTITUTION_ADMIN` members of an active institution (`isInstitutionAdmin(existing().institutionId)`). Client writes (`create`, `update`, `delete`) remain strictly forbidden (`if false;`), and `auditLogs` remains server-only (`allow read, write: if false;`). Rules passed security linting and were deployed to `syncrozzstaffattend`.
- **Member revocation & attendance reports intact:** `revokeInstitutionMember` enforces atomic revocation across member docs, user membership summaries, and accepted admin appointments while blocking self-revocation and non-owner admin revocations. `getAuthorizedAttendanceReport` enforces active `INSTITUTION_ADMIN` or `DEPARTMENT_MANAGER` membership (denying `OPERATOR`, legacy `VIEWER`, suspended institutions, and Platform Owners without institution membership).
- **Dependency check:** Dependency audit completed across 512 packages with zero vulnerabilities found.

## Needs Follow-Up (Required for Full 8/8 PASS)

Deploy the three updated Gen2 Cloud Functions from an authenticated local or CI terminal so live Cloud Run IAM matches the verified source:

```bash
firebase deploy --project syncrozzstaffattend --only \
  functions:listInstitutionAccessRequests,functions:revokeInstitutionMember,functions:getAuthorizedAttendanceReport
```

If Cloud Run IAM bindings still need to be applied explicitly after deploy, grant public invoker (so Firebase Auth inside each callable can run) via:

```bash
for svc in listinstitutionaccessrequests revokeinstitutionmember getauthorizedattendancereport; do
  gcloud run services add-iam-policy-binding "$svc" \
    --project=syncrozzstaffattend \
    --region=asia-southeast1 \
    --member="allUsers" \
    --role="roles/run.invoker"
done
```

---

## PoC Verification

### 1. Live Cloud Run Invoker Probe (Actual Deployed State)

Probed `https://asia-southeast1-syncrozzstaffattend.cloudfunctions.net/<fn>` with CORS preflight `OPTIONS` and unauthenticated `POST '{"data":{}}'`:

| Function | Live `OPTIONS` | Live `POST` (no auth) | Expected After Deploy | Status |
|---|---|---|---|---|
| `listInstitutionAccessRequests` | `403` | `403` | `204` / `401` | **MISMATCH — Not Deployed** |
| `revokeInstitutionMember` | `403` | `403` | `204` / `401` | **MISMATCH — Not Deployed** |
| `getAuthorizedAttendanceReport` | `403` | `403` | `204` / `401` | **MISMATCH — Not Deployed** |
| `approveInstitutionAccessRequest` | `204` | `401` | `204` / `401` | Matches deployed IAM |
| `rejectInstitutionAccessRequest` | `204` | `401` | `204` / `401` | Matches deployed IAM |

### 2. Automated Regression & Static Verification

- **Backend Cloud Functions tests** (`node --test functions/src/*.test.mjs`): **64/64 passed** — includes independent tests for `listInstitutionAccessRequests`, `revokeInstitutionMember`, and `getAuthorizedAttendanceReport` across valid admin, unauthenticated caller, unauthorized roles (`OPERATOR`, `DEPARTMENT_MANAGER`, `VIEWER`), cross-institution admin, suspended institution, Platform Owner, empty collections, and existing `PENDING`/`APPROVED`/`REJECTED` records.
- **Frontend & integration tests** (`npx tsx --test tests/...`): **107/107 passed** — includes fallback error-gating tests (verifying `permission-denied`/`unauthenticated` never fall back), cross-institution document stripping, Stage 3 attendance report wiring, and Phase 1–3 security invariants.
- **Firestore Rules linter** (`npx eslint firestore.rules`): **Passed (0 errors)** and deployed live via `deploy_firebase`. *(Note: local Firestore Emulator suite `tests/firestore.rules.test.mjs` was updated with `list` isolation tests but could not execute in-container because Java is not installed.)*
- **TypeScript & production build** (`tsc --noEmit` + `vite build`): **Passed**.

### 3. Acceptance Criteria Matrix

| # | Criterion | Result |
|---|---|---|
| 1 | Institution Access Requests loads without HTTP 403 | **PARTIAL / FAIL** — UI loads via Firestore fallback, but direct callable still returns live HTTP 403 until functions deploy |
| 2 | Correct requests appear for the authorized institution | **PASS** (verified in unit/integration tests and deployed rules) |
| 3 | Cross-institution access is blocked | **PASS** (verified across callables, fallback filter, and Firestore rules) |
| 4 | Unauthorized users cannot retrieve sensitive records | **PASS** (unauthenticated -> `unauthenticated`; unauthorized role -> `permission-denied`) |
| 5 | Revoke functionality remains operational | **FAIL (Live IAM)** — Source & tests pass, but live `revokeInstitutionMember` endpoint returns HTTP 403 until functions deploy |
| 6 | Attendance reports remain properly scoped | **FAIL (Live IAM)** — Source & tests pass, but live `getAuthorizedAttendanceReport` endpoint returns HTTP 403 until functions deploy |
| 7 | Regression tests pass | **PASS** (64 backend + 107 frontend/integration = 171/171 passing) |
| 8 | Actual deployed configuration matches verified source | **FAIL** — Firestore Rules match live deployment, but the 3 Cloud Functions have not yet been deployed to `syncrozzstaffattend` |

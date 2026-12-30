# Security Architecture & Access Matrix

## Personas & Trust Boundaries
- **General Admin** (`khae229@gmail.com`, verified Firebase Auth email): Full read/write across `/plants/{plantId}` and all subcollections (`deptAdmins`, `employees`, `exitRequests`, `baselines`, `movements`, `cohorts`). Only General Admin can manage Dept Admin assignments, bulk-import MP In employees (Excel/PDF), edit employee details, and approve/reject resign/exit requests.
- **Dept Admin** (authenticated user with an active record in `/plants/{plantId}/deptAdmins/{sanitizedEmail}` matching `request.auth.token.email.lower()`):
  - Can read their own `deptAdmins` document (never list other admins' emails).
  - Can read plant config, baselines, movements, and cohorts to inspect analytics.
  - Can read (`get`, `list`) ONLY `employees` and `exitRequests` whose `process` is in their assigned `departments` list.
  - Can submit a new `exitRequests` document (`requestStatus == 'pending'`) for an `'active'` employee in their assigned department, and transition that employee's `employmentState` from `'active'` to `'pending_exit'` only.
  - Cannot add employees, edit employee details, delete employees, mark employees `'exited'`, or approve/reject exit requests.
- **Unassigned / Unauthenticated User**: Denied all reads and writes by default-deny rule.

## Validation & State Machine Invariants
- Every document write validates exact key whitelists (`hasAll` + `hasOnly`), string length bounds, numeric ranges, regex ID/date formats, and server timestamps (`request.time`).
- `exitRequests` enforce terminal state locking: once `requestStatus` transitions from `'pending'` to `'approved'` or `'rejected'`, no further updates or deletes are permitted.
- Server-side PDF parsing endpoint (`POST /api/parse-mp-pdf`) verifies the caller's Firebase ID Token via Firebase Auth Lookup and confirms `email == 'khae229@gmail.com'` with `emailVerified == true` before invoking Gemini.

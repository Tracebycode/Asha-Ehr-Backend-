# 🛡️ Asha-EHR Backend RACH & RACI Matrix

> **Role Access Control & Hierarchy (RACH)** and **Architectural Component Responsibility Matrix (RACI)** for Asha-EHR Backend.

---

## 📐 RACH Framework Overview

The **Role Access Control & Hierarchy (RACH)** framework defines user authority levels, endpoint authorization guards, server-authoritative ownership enforcement, and clinical record workflow boundaries.

### Authority Hierarchy Levels

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ Level 1: phc_admin                                                          │
│ Administrative authority over PHC staff, area assignments & configuration.  │
├─────────────────────────────────────────────────────────────────────────────┤
│ Level 2: doctor                                                             │
│ Medical oversight, read-only diagnostic access across PHC catchment.        │
├─────────────────────────────────────────────────────────────────────────────┤
│ Level 3: anm (Auxiliary Nurse Midwife)                                      │
│ Field supervisor, task assignment, verification of health records.          │
├─────────────────────────────────────────────────────────────────────────────┤
│ Level 4: asha (Accredited Social Health Activist)                           │
│ Ground-level field data collector, family registration, offline sync.       │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 🔒 Endpoint Access & Role Permission Matrix

All endpoints (except `POST /api/auth/login` and `GET /health`) require a valid Bearer JWT in the `Authorization` header (`authenticateheader` middleware). Role restrictions are enforced by the `authorize(role)` middleware.

| Base Path | Path | HTTP Method | Auth Required | Authorized Roles | Primary Handler | Description |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `/api/auth` | `/login` | `POST` | ❌ | *Public* | `loginController` | Authenticate user via phone & password; returns access token |
| `/api/users` | `/create` | `POST` | ✅ | `phc_admin` | `createUserController` | Create new ANM, ASHA, or Doctor account bound to admin's `phc_id` |
| `/api/areas` | `/assign` | `POST` | ✅ | `phc_admin` | `assignAreaController` | Map user account (`user_id`) to a PHC catchment area (`area_id`) |
| `/api/families` | `/` | `POST` | ✅ | `asha` | `createFamilyController` | Register a new household; injects server-side ownership context |
| `/api/members` | `/` | `POST` | ✅ | `asha` | `createMemberController` | Register member to family (enforces global Aadhaar uniqueness) |
| `/api/members` | `/:id` | `PATCH` | ✅ | `asha` | `updateMemberController` | Update member details (version-locked, blocked if locked) |
| `/api/members` | `/:id` | `DELETE` | ✅ | `asha` | `deleteMemberController` | Soft-delete member record (`is_active = false`) |
| `/api/members` | `/:id/workflow`| `PATCH` | ✅ | `asha` | `transitionWorkflowController` | Advance member workflow state (`draft` $\rightarrow$ `submitted`) |
| `/api/health-records` | `/` | `POST` | ✅ | `asha` | `createHealthRecordController` | Create clinical visit record (`general`, `anc`, `pnc`, `immunization`) |
| `/api/health-records` | `/:id` | `PATCH` | ✅ | `asha` | `updateHealthRecordController` | Update record `data_json` (version-locked, blocked if locked) |
| `/api/health-records` | `/:id` | `DELETE` | ✅ | `asha` | `deleteHealthRecordController` | Soft-delete clinical record (blocked if locked) |
| `/api/health-records` | `/:id/workflow`| `PATCH` | ✅ | Any Auth | `transitionWorkflowController` | Transition workflow state (role-gated for verification) |
| `/api/sync` | `/` | `POST` | ✅ | Any Auth | `syncController` | Bidirectional push/pull sync engine for offline mobile client |
| `/health` | `/` | `GET` | ❌ | *Public* | Inline Express handler | Server liveness and health check probe |

---

## 🏛️ Data Ownership & Area Scope Boundary Rules

### 1. Server-Authoritative Ownership Injection
Clients are never permitted to specify or override ownership fields (`phc_id`, `area_id`, `asha_id`). During single resource operations and sync batches:
- **`phc_id`**: Derived from the user's account row in `users` via JWT.
- **`asha_id`**: Set to the authenticated user's ID (`user.userid`).
- **`area_id`**: Resolved via active mapping in `user_area_map`.

### 2. Area Boundary Enforcement
An ASHA worker is restricted to creating and modifying records for members and families within her assigned catchment area.
- If an ASHA attempts to create a health record for a member assigned to a different ASHA/area, the service throws `403 Forbidden`:
  > *"Forbidden: you can only create records for members assigned to you"*

### 3. Record Lock Immutability
When a health record reaches the `locked` status (set by a supervisory role):
- Any subsequent `PATCH` or `DELETE` attempt throws `403 Forbidden`:
  > *"Cannot update a locked health record"*
  > *"Cannot delete a locked health record"*

---

## 🔄 Workflow State & Verification Authority Matrix

The clinical workflow state machine restricts state transitions based on the user's role and authority level.

| Current State | Target State | Allowed Transition Roles | Notes & Rules |
| :--- | :--- | :--- | :--- |
| `draft` | `submitted` | `asha` | Initial submission after field visit completed |
| `submitted` | `verified` | `supervisor`, `phc_officer`, `admin` | Supervisory verification of clinical data |
| `verified` | `locked` | `supervisor`, `phc_officer`, `admin` | Final lock; renders record permanently immutable |
| `verified` | `corrected` | `supervisor`, `phc_officer`, `admin` | Rejection/correction path requested by supervisor |
| `corrected` | `submitted` | `asha` | ASHA re-submits corrected visit data |
| `locked` | *Any* | *None (Forbidden)* | No transitions allowed out of `locked` state |

---

## 📊 RACI Component Responsibility Matrix

The RACI matrix details organizational and layer responsibilities across key system operations:
- **R - Responsible**: The component that performs the action / execution.
- **A - Accountable**: The component that approves/owns the final decision or outcome.
- **C - Consulted**: The component providing inputs or data contracts.
- **I - Informed**: The component notified of progress or results.

| Operation / Subsystem | Express Router | Auth & Validation Middleware | Controller Layer | Service Layer | Repository / DB Layer |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Authentication & JWT Issuance** | R | C | R | A | R |
| **User Creation (PHC Admin)** | R | R (Zod) | C | A | R |
| **Area Assignment Mapping** | R | R (Zod) | C | A | R |
| **Family & Member Registration** | R | R (Zod) | C | A | R |
| **Health Record CRUD & Lockdown** | R | R (Role Gate) | C | A | R |
| **Workflow State Machine** | R | R (Role Gate) | C | A | R |
| **Offline Sync Idempotency** | R | R (Zod) | C | A | R (SQL Log) |
| **Offline Push (Apply Changes)** | R | R | C | A | R (ON CONFLICT) |
| **Offline Pull (Delta Calculation)** | R | R | C | A | R (`global_sync_seq`) |
| **Global Error Handling** | I | R (`AppError`) | I | C | I |

---

## 🛡️ Security Enforcement Pipeline Flowchart

Every incoming HTTP request traverses a multi-stage security pipeline before any database query executes:

```
[ Incoming HTTP Request ]
          │
          ▼
┌───────────────────────────────────┐
│ 1. CORS & JSON Parsing Middleware │
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 2. authenticateheader Middleware  │ ──► (Missing / Invalid Bearer JWT) ──► HTTP 401 Unauthorized
│    Decodes JWT payload            │
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 3. authorize(role) Middleware     │ ──► (Role mismatch e.g. asha != phc_admin) ──► HTTP 403 Forbidden
│    Enforces RBAC route rules      │
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 4. Zod Request Validation         │ ──► (Invalid body payload schema) ──► HTTP 400 Bad Request
│    Validates data types & fields  │
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 5. Controller Layer               │
│    Unpacks req.body & req.user    │
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 6. Service Layer (BEGIN Txn)      │
│    • Resolves AshaContext         │ ──► (Cross-area/ownership breach) ──► HTTP 403 Forbidden
│    • Checks workflow status       │ ──► (Locked record edit attempt) ──► HTTP 403 Forbidden
│    • Verifies version match       │ ──► (Optimistic version conflict) ──► HTTP 409 Conflict
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 7. Repository Layer (SQL Exec)    │
│    Parameterized PoolClient SQL   │
└─────────────────┬─────────────────┘
                  │
                  ▼
┌───────────────────────────────────┐
│ 8. COMMIT Transaction             │ ──► Returns JSON Response (HTTP 200/201)
└───────────────────────────────────┘
```

# 🧠 Asha-EHR Backend Memory & Architecture Guide

> **Project Reference Document**  
> System Memory, Data Schemas, Architecture Patterns, Sync Algorithms, and Operational Rules for Asha-EHR Backend.

---

## 📌 Executive Summary

**Asha-EHR Backend** is an offline-first, sync-capable REST API built with **Node.js**, **Express.js 5**, and **TypeScript 5**, backed by **PostgreSQL (Supabase)**. 

The primary mission of Asha-EHR is to digitise rural healthcare workflows in India. It serves a mobile client (built with Flutter and local SQLite) used by **ASHA (Accredited Social Health Activist)** workers in field environments with intermittent or non-existent internet connectivity, while enabling supervisory and administrative access for **ANM (Auxiliary Nurse Midwife)**, **Doctors**, and **PHC Admins**.

### Key System Attributes
- **Offline-First Bidirectional Sync**: Multi-entity push/pull engine with optimistic concurrency and idempotency.
- **Server-Authoritative Ownership**: Client cannot spoof ownership fields (`phc_id`, `area_id`, `asha_id`); all ownership context is derived server-side from JWT tokens and database relationships.
- **Strict Role-Based Access Control (RBAC)**: Hierarchical authority levels (1 to 4) enforced per endpoint.
- **Auditability & Concurrency**: Monotonic sync sequencing (`global_sync_seq`), version-locking for optimistic concurrency, soft deletes, and comprehensive write-level audit logging.
- **Clinical Workflow State Machine**: Multi-state lifecycle (`draft` → `submitted` → `verified` → `locked`) for healthcare records.

---

## ⚙️ Technology Stack

| Layer | Technology | Version / Details |
| :--- | :--- | :--- |
| **Runtime** | Node.js | $\ge 18.0.0$ |
| **Language** | TypeScript | `^5.9.3` |
| **Framework** | Express.js | `^5.2.1` |
| **Database** | PostgreSQL | Supabase hosted (`pg` pool `^8.18.0`) |
| **Validation** | Zod | `^4.3.6` |
| **Authentication** | JWT (`jsonwebtoken`) | Access Token (15 min) + Refresh Token (7 days) |
| **Password Hashing** | Bcrypt (`bcrypt`) | `^6.0.0` (10 salt rounds) |
| **Dev Tools** | `ts-node`, `dotenv` | `ts-node ^10.9.2`, `dotenv ^17.2.4` |

---

## 📁 Project Architecture & File Tree

```
Asha-EHR Backend/
├── infra/
│   ├── architecture.md               # High-level deployment architecture notes
│   └── migrations/
│       └── db/                       # Ordered SQL migration scripts
│           ├── 000_triggers_function.sql
│           ├── 000.1_create_organisation.sql
│           ├── 001_create_phcs.sql
│           ├── 002_create_phc_areas.sql
│           ├── 003_create_users.sql
│           ├── 004_create_user_area_map.sql
│           ├── 005_create_families.sql
│           ├── 006_create_family_members.sql
│           ├── 007_create_health_records.sql
│           ├── 008_create_tasks.sql
│           ├── 009_create_sync_logs.sql
│           ├── 010_create_conflict_logs.sql
│           ├── 020_indexes_health_records.sql
│           └── 020_indexes_tasks.sql
├── md/                                # Technical documentation directory
│   ├── memory.md                     # System memory & architectural guide (this file)
│   └── rach.md                       # Role Access Control & Hierarchy matrix
├── src/
│   ├── app.ts                        # Express application, CORS, JSON parser, route mounting
│   ├── server.ts                     # HTTP server startup & port listener
│   ├── lib/
│   │   ├── db.ts                     # PostgreSQL client pool configuration
│   │   └── password.ts               # Bcrypt password hashing and comparison utilities
│   ├── middleware/
│   │   ├── auth.ts                   # JWT header authentication & RBAC authorization
│   │   └── globalerrorhandler.ts     # Centralized AppError-aware Express error handler
│   ├── utils/
│   │   ├── Apperror.ts               # Custom operational error class (AppError)
│   │   └── jwt.ts                    # JWT token signing & verification utilities
│   ├── types/
│   │   ├── express.d.ts              # Express Request interface augmentation (req.user)
│   │   └── userjwt.ts                # JWT decoded payload type definition
│   └── modules/
│       ├── area/                     # Area mapping module (PHC Admin)
│       ├── auth/                     # Authentication & login module
│       ├── family/                   # Household registration module (ASHA)
│       ├── health/                   # Clinical record management & workflow module
│       ├── members/                  # Family member CRUD & identity module
│       ├── sync/                     # Bidirectional offline sync engine
│       ├── tasks/                    # Task assignment module (ANM → ASHA, WIP)
│       └── users/                    # User account management module (PHC Admin)
├── .env                              # Environment variable configuration
├── package.json                      # Dependencies and script definitions
├── README.md                         # General repository overview
├── api.md                            # Comprehensive API endpoint reference
└── tsconfig.json                     # TypeScript compiler options
```

### Module Design Blueprint
Each business module inside `src/modules/<module_name>/` follows a clean 7-layer design pattern:
1. `<module>.routes.ts`: Defines Express routes, mounting auth, role checking, and Zod middleware.
2. `<module>.controller.ts`: Thin controller layer extracting request params/body and returning standardized JSON responses.
3. `<module>.services.ts`: Encapsulates business domain logic, validation checks, and database transaction control (`BEGIN` / `COMMIT` / `ROLLBACK`).
4. `<module>.repository.ts`: Handles raw, parameterized SQL execution via `pg.Pool` or `PoolClient`.
5. `<module>.schema.ts`: Defines Zod validation schemas for input payloads.
6. `<module>.types.ts`: TypeScript type declarations and interface definitions.
7. `<module>.middleware.ts`: Middleware functions wrapping Zod schema parser errors into `AppError` instances.

---

## 🗄️ Database Schemas & Patterns

All domain tables in PostgreSQL utilize a standardized core column set to support offline-first sync, concurrency control, soft deletion, and audit tracking.

### Universal Columns Pattern
```sql
id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
version              INT NOT NULL DEFAULT 1,                       -- Optimistic concurrency lock
is_active            BOOL NOT NULL DEFAULT true,                    -- Soft delete flag
workflow_status      TEXT DEFAULT 'draft',                         -- Workflow state (draft|submitted|verified|locked)
sync_seq             BIGINT DEFAULT nextval('global_sync_seq'),    -- Global monotonic sequence for delta tracking
created_at           TIMESTAMPTZ DEFAULT NOW(),
updated_at           TIMESTAMPTZ DEFAULT NOW(),                    -- Maintained via DB trigger
device_created_at    TIMESTAMPTZ,                                  -- Client device timestamp
device_updated_at    TIMESTAMPTZ,                                  -- Client device timestamp
last_modified_by     UUID REFERENCES users(id),                    -- User ID who last mutated row
last_modified_role   TEXT,                                         -- User role at mutation time
last_modified_device TEXT                                          -- Device identifier
```

### Database Tables Overview

| Table | Description | Key Foreign Keys & Constraints |
| :--- | :--- | :--- |
| `organisations` | Root administrative organizations | Primary entity boundary |
| `phcs` | Primary Health Centres under an organisation | `org_id REFERENCES organisations(id)` |
| `phc_areas` | Villages, sub-centres, or catchment areas | `phc_id REFERENCES phcs(id)` |
| `users` | Accounts for PHC Admins, Doctors, ANMs, ASHAs | `phc_id REFERENCES phcs(id)`, `phone` (UNIQUE) |
| `user_area_map` | Mapping linking ASHAs/ANMs to areas | `user_id REFERENCES users(id)`, `area_id REFERENCES phc_areas(id)` |
| `families` | Registered household records | `phc_id`, `area_id`, `asha_id` |
| `family_members` | Individuals belonging to registered families | `family_id REFERENCES families(id)`, `adhar_number` (UNIQUE) |
| `health_records` | Clinical visit assessments (`general`, `anc`, `pnc`, `immunization`, `nutrition`) | `member_id REFERENCES family_members(id)`, `data_json` (JSONB) |
| `tasks` | Action items assigned by ANMs to ASHAs | `asha_id`, `member_id`, `area_id` |
| `sync_requests` | Idempotency log for sync operations | `request_id` (PRIMARY KEY, UUID) |
| `conflict_logs` | Audit table storing sync conflicts | `request_id`, `table_name`, `entity_id` |

---

## 🔐 Role Access & Authority Model

| Role Key | Role Name | Authority Level | Core Permissions |
| :--- | :--- | :---: | :--- |
| `phc_admin` | PHC Administrator | 1 | Creates user accounts, assigns areas to staff, system management |
| `doctor` | Medical Officer | 2 | Read-only clinical records access, diagnostic inspection |
| `anm` | Auxiliary Nurse Midwife | 3 | Field supervision, task assignment to ASHAs, record verification |
| `asha` | ASHA Worker | 4 | Registers families, manages members, records health visits, runs offline sync |

### Server-Authoritative Context Resolution
The backend never trusts ownership fields sent by clients (`phc_id`, `area_id`, `asha_id`). Instead, when an ASHA worker authenticates:
1. `req.user` is populated from the verified JWT payload (`userid`, `role`, `phc_id`).
2. During single operations or sync processing, `FetchAshaData(userId)` queries the DB:
   ```sql
   SELECT u.id AS user_id, u.phc_id, u.role, uam.area_id
   FROM users u
   JOIN user_area_map uam ON u.id = uam.user_id
   WHERE u.id = $1 AND u.is_active = true AND uam.is_active = true
   LIMIT 1
   ```
3. The resulting `AshaContext` is injected directly into all insert and update queries server-side.

---

## 🔄 Bidirectional Sync Engine Architecture

The sync engine (`/api/sync`) handles batch multi-entity synchronisation between local SQLite databases on mobile clients and the PostgreSQL database.

```
                  ┌─────────────────────────────────────────┐
                  │          Flutter Mobile Client          │
                  └────────────────────┬────────────────────┘
                                       │ POST /api/sync (JWT)
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                             Express Sync Router                             │
│  1. Authentication & Role Check (authenticateheader)                        │
│  2. Payload Validation (Zod syncSchema)                                     │
│  3. Fetch AshaContext (FetchAshaData)                                       │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ BEGIN Transaction
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                          Idempotency Check Engine                           │
│  • Query sync_requests table by request_id                                  │
│  • If cached response exists → ROLLBACK & return cached response            │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ New Request
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                        Foreign-Key Safe Write Loop                          │
│  Process in strict order:                                                   │
│  1. families  ──►  2. family_members  ──►  3. health_records  ──►  4. tasks │
│                                                                             │
│  For each entity change:                                                    │
│  • Inject AshaContext (phc_id, area_id, asha_id, audit fields)              │
│  • Field Whitelist Validation (reject invalid columns)                      │
│  • Operation:                                                               │
│      - INSERT  ──► ON CONFLICT (id) DO NOTHING (return inserted/skipped)    │
│      - UPDATE  ──► WHERE id = $1 AND version = $2 AND is_active = true       │
│                    (success → updated; version mismatch → ConflictEntry)   │
│      - DELETE  ──► Soft delete: is_active = false, version++, sync_seq++    │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ Write Complete
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                             Delta Pull Engine                               │
│  • Query modified rows WHERE sync_seq > last_sync_seq                       │
│  • Parallel fetch across tables (LIMIT 200 per table)                        │
│  • Compute new_sync_seq = MAX(sync_seq, last_sync_seq)                       │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                          Idempotency Persistence                            │
│  • Store response payload in sync_requests table (request_id, user_id)     │
│  • COMMIT Transaction                                                       │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ 200 OK Response
                                       ▼
                  ┌─────────────────────────────────────────┐
                  │ { applied, conflicts, changes, new_seq }│
                  └─────────────────────────────────────────┘
```

### Sync Engine Data Contracts

#### Request Payload
```json
{
  "request_id": "c1f7a9d0-8f23-4b61-912a-3e5f2b8c9d10",
  "device_id": "device-asha-402",
  "last_sync_seq": 1045,
  "changes": {
    "families": [],
    "family_members": [],
    "health_records": [],
    "tasks": []
  }
}
```

#### Response Payload
```json
{
  "applied": [
    { "table": "families", "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" }
  ],
  "conflicts": [
    {
      "table": "family_members",
      "id": "e4a2b1c3-d4e5-4f6a-8b9c-0d1e2f3a4b5c",
      "server_version": 3,
      "server_data": { "name": "Ramesh Kumar", "version": 3 }
    }
  ],
  "changes": {
    "families": [],
    "family_members": [],
    "health_records": []
  },
  "new_sync_seq": 1052
}
```

---

## ⚡ Workflow State Machine & Record Lifecycle

Health records and family member profiles progress through a controlled state machine:

```
    ┌────────┐          ┌───────────┐          ┌──────────┐          ┌────────┐
    │ draft  │ ───────► │ submitted │ ───────► │ verified │ ───────► │ locked │
    └────────┘          └───────────┘          └────┬─────┘          └────────┘
                             ▲                      │
                             │   ┌───────────┐      │ (Supervisor request correction)
                             └───│ corrected │ ◄────┘
                                 └───────────┘
```

### State Machine Transition Rules
- `draft` $\rightarrow$ `submitted`: Performed by ASHA after initial field data capture.
- `submitted` $\rightarrow$ `verified`: Performed by supervisory roles (`supervisor`, `phc_officer`, `admin`).
- `verified` $\rightarrow$ `locked`: Final archival state; record becomes strictly read-only.
- `verified` $\rightarrow$ `corrected`: Supervisor flags record for correction.
- `corrected` $\rightarrow$ `submitted`: ASHA re-submits updated record.
- **Lock Protection**: Any edit (`PATCH`) or soft delete (`DELETE`) attempt on a `locked` record throws HTTP `403 Forbidden`.

---

## 🛡️ Error Handling & Security Model

### Custom AppError Class
The application uses a custom `AppError` class inheriting from JavaScript's native `Error`:
```typescript
export default class AppError extends Error {
    constructor(
        public message: string,
        public statusCode: number,
        public errors?: Record<string, string[]>,
    ) {
        super(message);
    }
}
```

### Global Error Handler Middleware
Located in `src/middleware/globalerrorhandler.ts`:
- Catches `AppError` instances and returns formatted JSON: `{ message, errors }` with appropriate status code (`400`, `401`, `403`, `404`, `409`, `422`).
- Catches unhandled errors, logs full trace to server console, and returns `500 Internal Server Error` without exposing stack traces to the client.

### Connection Management
All transactions acquire a client from `pg.Pool` via `await pool.connect()`, execute operations within a `try/catch/finally` block ensuring `client.release()` is executed in the `finally` block to prevent connection leaks.

---

## 🚀 Environment Setup & Operating Commands

### Environment Variables (`.env`)
```env
PORT=3000
DATABASE_URL="postgresql://postgres:password@db.supabase.co:5432/postgres"
ACCESS_TOKEN_SECRET="super-secret-access-key-change-in-prod"
REFRESH_TOKEN_SECRET="super-secret-refresh-key-change-in-prod"
```

### Command Execution
```bash
# 1. Install Dependencies
npm install

# 2. Run Development Server (with ts-node auto-compilation)
npm run dev

# 3. Build Production JavaScript Assets
npx tsc

# 4. Run Production Build
npm start
```

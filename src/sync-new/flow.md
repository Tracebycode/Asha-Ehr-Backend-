# 🔄 Asha-EHR Sync Engine Architecture & Information Flow (`flow.md`)

> **Comprehensive Technical Guide**  
> Complete operational breakdown of the offline-first sync engine in `src/sync-new/`.  
> Details end-to-end data lifecycle, field semantics, global monotonic sequence tracking, optimistic concurrency control (OCC), foreign-key aggregate hierarchies, and conflict resolution.

---

## 📑 Table of Contents
1. [High-Level Architectural Overview](#1-high-level-architectural-overview)
2. [End-to-End Execution Flow (Sequence Diagram)](#2-end-to-end-execution-flow-sequence-diagram)
3. [Aggregate Hierarchy & Dependency Order](#3-aggregate-hierarchy--dependency-order)
4. [Comprehensive Payload & Field Dictionary](#4-comprehensive-payload--field-dictionary)
   - [Request Envelope Fields](#request-envelope-fields)
   - [Family Aggregate (`FamilySyncUnit`)](#family-aggregate-familysyncunit)
   - [Root Family Entity (`FamilyData`)](#root-family-entity-familydata)
   - [Family Member Entity (`FamilyMemberData`)](#family-member-entity-familymemberdata)
   - [Health Record Entity (`HealthRecordData`)](#health-record-entity-healthrecorddata)
   - [Device Metadata (`DeviceMetadata`)](#device-metadata-devicemetadata)
5. [Concurrency Control: Versioning & Conflict Detection](#5-concurrency-control-versioning--conflict-detection)
6. [Monotonic Sequence Tracking (`global_sync_seq`) & Delta Pull](#6-monotonic-sequence-tracking-global_sync_seq--delta-pull)
7. [Server-Authoritative Ownership Injection](#7-server-authoritative-ownership-injection)
8. [Response Structure & Client Reconciliation](#8-response-structure--client-reconciliation)

---

## 1. High-Level Architectural Overview

The **Asha-EHR Sync Engine** (`POST /api/sync-new`) provides bidirectional synchronization between mobile clients (Flutter apps storing records in local SQLite) and the central PostgreSQL database.

Mobile health workers (ASHAs) operate in remote rural areas with intermittent connectivity. They collect household demographic data and clinical visit records offline, then sync in batches whenever an internet connection is established.

### Core Principles
1. **Aggregate Processing**: All related records (a family, its members, and their health records) are bundled together into `FamilySyncUnit`s to prevent foreign key errors.
2. **Strict Foreign-Key Order**: Entities within each aggregate unit are processed in strict dependency sequence:
   $$\text{Family (Root)} \longrightarrow \text{Family Members} \longrightarrow \text{Health Records}$$
3. **Server-Authoritative Ownership**: Clients can never spoof administrative jurisdiction (`phc_id`, `area_id`, `asha_id`). These are resolved server-side from JWT authentication.
4. **Optimistic Concurrency Control (OCC)**: Every entity maintains a numeric `version`. Updates and soft deletes must match the server's current version or a conflict is reported.
5. **Monotonic Delta Sequencing**: Every mutation increments a global sequence counter (`global_sync_seq`). Clients receive only records modified after their `last_sync_seq`.
6. **Transaction Idempotency**: Identical `request_id`s return cached responses without re-executing transactions.

---

## 2. End-to-End Execution Flow (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor ASHA as ASHA Mobile Device (SQLite)
    participant API as Express Router & Middleware
    participant Svc as Sync Service
    participant Repo as Sync Repository
    participant DB as PostgreSQL (Supabase)

    ASHA->>API: POST /api/sync-new (Bearer JWT, SyncRequestBody)
    
    rect rgb(240, 248, 255)
        Note over API: Step 1: Authentication & Schema Validation
        API->>API: authenticateheader (verify JWT & extract user context)
        API->>API: validateSyncNewRequest (Zod schema validation)
    end

    API->>Svc: processSyncNewService(body, user)

    rect rgb(255, 250, 240)
        Note over Svc,DB: Step 2: Begin DB Transaction & Idempotency Check
        Svc->>DB: BEGIN Transaction
        Svc->>Repo: findStoredSyncResponse(request_id)
        Repo->>DB: SELECT response_payload FROM sync_requests WHERE request_id = $1
        alt Idempotency Hit (request_id exists)
            DB-->>Repo: Cached response found
            Repo-->>Svc: Cached SyncResponse
            Svc->>DB: ROLLBACK Transaction
            Svc-->>API: Return Cached SyncResponse
            API-->>ASHA: 200 OK (Cached Response)
        end
    end

    rect rgb(240, 255, 240)
        Note over Svc,DB: Step 3: Authoritative Context Lookup
        Svc->>Repo: fetchAshaData(user.userid)
        Repo->>DB: SELECT u.id, u.phc_id, u.role, uam.area_id FROM users u JOIN user_area_map uam...
        DB-->>Repo: AshaDataType { user_id, phc_id, area_id, role }
        Repo-->>Svc: ashaCtx
    end

    rect rgb(255, 245, 245)
        Note over Svc,DB: Step 4: Write Processing in FK-Safe Aggregate Order
        loop For each FamilySyncUnit
            opt Family Change (Root)
                Svc->>Repo: insertFamilySync / updateFamilySync / deleteFamilySync
                Repo->>DB: Execute explicit parameterized SQL
                DB-->>Repo: Success or Conflict
                Repo-->>Svc: Outcome ("inserted" | "updated" | ConflictEntry)
            end
            opt Members Changes
                loop For each Member
                    Svc->>Repo: insertMemberSync / updateMemberSync / deleteMemberSync
                    Repo->>DB: Execute explicit parameterized SQL
                    DB-->>Repo: Success or Conflict
                    Repo-->>Svc: Outcome ("inserted" | "updated" | ConflictEntry)
                end
            end
            opt Health Records Changes
                loop For each Health Record
                    Svc->>Repo: insertHealthRecordSync / updateHealthRecordSync / deleteHealthRecordSync
                    Repo->>DB: Execute explicit parameterized SQL
                    DB-->>Repo: Success or Conflict
                    Repo-->>Svc: Outcome ("inserted" | "updated" | ConflictEntry)
                end
            end
        end
    end

    rect rgb(245, 240, 255)
        Note over Svc,DB: Step 5: Delta Pulling
        Svc->>Repo: pullAllDeltas(last_sync_seq)
        par Pull Families
            Repo->>DB: SELECT * FROM families WHERE sync_seq > $1 ORDER BY sync_seq LIMIT 200
        and Pull Members
            Repo->>DB: SELECT * FROM family_members WHERE sync_seq > $1 ORDER BY sync_seq LIMIT 200
        and Pull Health Records
            Repo->>DB: SELECT * FROM health_records WHERE sync_seq > $1 ORDER BY sync_seq LIMIT 200
        end
        DB-->>Repo: Delta rows from each table
        Repo-->>Svc: { changes, new_sync_seq = MAX(rows.sync_seq, last_sync_seq) }
    end

    rect rgb(250, 250, 250)
        Note over Svc,DB: Step 6: Commit & Persist Idempotency
        Svc->>Repo: storeSyncResponse(request_id, user.userid, device_id, response)
        Repo->>DB: INSERT INTO sync_requests ...
        Svc->>DB: COMMIT Transaction
    end

    Svc-->>API: SyncResponse { applied, conflicts, changes, new_sync_seq }
    API-->>ASHA: 200 OK (SyncResponse)
```

---

## 3. Aggregate Hierarchy & Dependency Order

Relational databases enforce foreign key integrity. A `health_record` cannot exist without a valid `family_member`, and a `family_member` cannot exist without a `family`.

In the old sync implementation, tables were pushed in arbitrary flat lists. If a member arrived before its family, the database threw a foreign key violation constraint error (`23503`).

In the new engine, data is organized as a **Domain-Driven Aggregate**:

```mermaid
graph TD
    subgraph FamilySyncUnit["FamilySyncUnit (Root Boundary: family_id)"]
        F["Family Entity (Root)<br/>Table: families<br/>• id: UUID<br/>• address, landmark, head_member_id"]
        
        M1["Member 1 (Head)<br/>Table: family_members<br/>• id: UUID<br/>• relation: 'head'"]
        M2["Member 2 (Spouse/Child)<br/>Table: family_members<br/>• id: UUID<br/>• relation: 'spouse'"]
        
        HR1["Health Record 1 (ANC)<br/>Table: health_records<br/>• member_id: Member 1<br/>• visit_type: 'anc'"]
        HR2["Health Record 2 (Immunization)<br/>Table: health_records<br/>• member_id: Member 2<br/>• visit_type: 'immunization'"]
        
        F -->|1. Root Insert/Update| M1
        F -->|1. Root Insert/Update| M2
        M1 -->|2. Child Member Created| HR1
        M2 -->|2. Child Member Created| HR2
    end
```

### Processing Sequence within each Unit:
1. **Family Root (`unit.family`)**:
   - Creates or updates the household row in `families`.
   - Guaranteed to exist before any member rows reference it.
2. **Family Members (`unit.members[]`)**:
   - Each member inherits `family_id` from `unit.family_id` (or `member.data.family_id`).
   - Inserts or updates individuals in `family_members`.
3. **Health Records (`unit.health_records[]`)**:
   - References `member_id` created in step 2.
   - Inserts clinical assessments in `health_records`.

---

## 4. Comprehensive Payload & Field Dictionary

### Request Envelope Fields

| Field Name | Type | Constraint | Purpose & Flow |
| :--- | :--- | :--- | :--- |
| `request_id` | `string` | UUIDv4 (Required) | **Idempotency Token**. Checked against `sync_requests.request_id`. If already processed, skips writes and returns cached response. |
| `device_id` | `string` | Non-empty string | **Hardware Telemetry**. Identifies physical tablet/phone. Saved in `sync_requests`, audit columns, and `health_records.device_id`. |
| `last_sync_seq` | `number` | Integer $\ge 0$ | **Client Watermark**. The highest `sync_seq` currently known by the mobile device. Server returns rows modified where `sync_seq > last_sync_seq`. |
| `family_units` | `Array` | Array of `FamilySyncUnit` | **Aggregate Batches**. List of household units containing mutations to apply. |

---

### Family Aggregate (`FamilySyncUnit`)

```typescript
export interface FamilySyncUnit {
  family_id: string;                                   // Root household UUID
  family?: SyncChange<FamilyData>;                     // Root household mutation (Optional)
  members?: SyncChange<FamilyMemberData>[];            // Member mutations (Optional)
  health_records?: SyncChange<HealthRecordData>[];     // Health record mutations (Optional)
}
```

---

### Root Family Entity (`FamilyData`)

Target table: `public.families`

| Field | Type | Modifiable | Description |
| :--- | :--- | :---: | :--- |
| `id` | `UUID` | No (Client-gen) | Matches `family_id`. Primary key. |
| `head_member_id` | `UUID \| null` | Yes | Foreign key to `family_members.id` designating household head. |
| `address_line` | `string \| null`| Yes | Physical residential location. |
| `landmark` | `string \| null`| Yes | Notable nearby landmark for field worker navigation. |
| `phc_id` | `UUID` | **Server Only** | Primary Health Centre ID, injected from authenticated user's profile. |
| `area_id` | `UUID` | **Server Only** | Catchment area ID, injected from `user_area_map`. |
| `asha_id` | `UUID` | **Server Only** | User ID of the ASHA worker assigned to the area. |
| `version` | `integer` | Auto | Concurrency lock. Starts at 1, incremented by 1 on every update/delete. |
| `workflow_status`| `string` | Auto | Default: `'draft'`. Transitioned via verification workflows. |
| `is_active` | `boolean` | Auto | Soft delete flag (`true` = active, `false` = deleted). |
| `sync_seq` | `bigint` | Auto | Incremented via `nextval('global_sync_seq')` on every write. |

---

### Family Member Entity (`FamilyMemberData`)

Target table: `public.family_members`

| Field | Type | Validation / Allowed Values | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | UUIDv4 (Client-generated) | Primary key for the patient/individual. |
| `family_id` | `UUID` | Must match valid `families.id` | Household to which this member belongs. |
| `name` | `string` | Minimum length 1 | Full name of member. |
| `gender` | `string` | `'male' \| 'female' \| 'other'` | Biological / legal gender. |
| `relation` | `string` | `'head'`, `'spouse'`, `'son'`, `'daughter'`, `'father'`, `'mother'`, `'grandparent'`, `'other'` | Relation relative to household head. |
| `dob` | `string \| null`| Date format (`YYYY-MM-DD`) | Date of birth. |
| `adhar_number` | `string \| null`| 12-digit numeric string | Indian National Aadhaar ID (Unique index). |
| `phone` | `string \| null`| 10-digit mobile number | Primary contact phone number. |
| `next_visit_date`| `string \| null`| Date format (`YYYY-MM-DD`) | Scheduled follow-up visit date. |
| `is_alive` | `boolean` | Default: `true` | Vital status. |

---

### Health Record Entity (`HealthRecordData`)

Target table: `public.health_records`

| Field | Type | Validation / Allowed Values | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | UUIDv4 (Client-generated) | Primary key for the encounter/observation. |
| `member_id` | `UUID` | Must match `family_members.id` | Individual receiving care. |
| `visit_type` | `string` | `'general'`, `'anc'`, `'pnc'`, `'immunization'`, `'nutrition'` | Clinical domain encounter type. |
| `data_json` | `object` | JSONB object | Clinical observation payload (e.g., BP, weight, gestational age, vaccines). |
| `phc_id` | `UUID` | **Server Injected** | Derived from ASHA context. |
| `area_id` | `UUID` | **Server Injected** | Derived from ASHA context. |
| `asha_id` | `UUID` | **Server Injected** | Authoring ASHA user ID. |

---

### Device Metadata (`DeviceMetadata`)

Attached optionally to any `SyncChange`:

```typescript
export interface DeviceMetadata {
  device_created_at?: string | null;  // ISO timestamp when client created record locally
  device_updated_at?: string | null;  // ISO timestamp when client edited record locally
  last_modified_device?: string | null; // Identifier of hardware device
}
```

---

## 5. Concurrency Control: Versioning & Conflict Detection

To prevent data loss in multi-device offline environments, the engine uses **Optimistic Concurrency Control (OCC)** based on the entity's `version` integer.

### The OCC Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> NewClientRecord: Client generates UUID locally (version = 1)
    
    NewClientRecord --> ServerInsert: POST /api/sync-new (operation: 'insert')
    state ServerInsert {
        [*] --> CheckPK: ON CONFLICT (id) DO NOTHING
        CheckPK --> RowInserted: ID does not exist in DB (version = 1)
        CheckPK --> RowSkipped: ID already exists (idempotent retry)
    }
    
    RowInserted --> ActiveInDB: Stored in DB (version = 1)
    RowSkipped --> ActiveInDB: Treated as applied

    ActiveInDB --> ClientMutates: User edits record on device
    ClientMutates --> ServerUpdate: POST /api/sync-new (operation: 'update', client_version: 1)
    
    state ServerUpdate {
        [*] --> CompareVersion: WHERE id = $1 AND version = $2 AND is_active = true
        CompareVersion --> UpdateSuccess: Server version == 1 (bump version = 2, sync_seq++)
        CompareVersion --> ConflictDetected: Server version != 1 (e.g., server version is 2)
    }
    
    UpdateSuccess --> ActiveInDB: Updated successfully (Applied)
    ConflictDetected --> ClientConflictResponse: Returns ConflictEntry with current server snapshot
    ClientConflictResponse --> ClientReconciles: Mobile app resolves conflict (LWW / user prompt)
```

### Operation Behaviors

#### 1. `operation: "insert"`
- Executed via:
  ```sql
  INSERT INTO <table> (...)
  VALUES (...)
  ON CONFLICT (id) DO NOTHING
  RETURNING id;
  ```
- If the row already exists (e.g., from an interrupted previous sync retry), `rowCount == 0`. This is treated as **`"skipped"`**, which counts as successfully applied (idempotent).
- Returns `{ table, id }` in `applied[]`.

#### 2. `operation: "update"`
- Executed via:
  ```sql
  UPDATE <table>
  SET <columns>, version = version + 1, sync_seq = nextval('global_sync_seq'), updated_at = NOW()
  WHERE id = $id AND version = $client_version AND is_active = true
  RETURNING id;
  ```
- **If row matched (`rowCount > 0`)**: Version increments, returns `{ table, id }` in `applied[]`.
- **If row mismatched (`rowCount == 0`)**: Version mismatch or soft-deleted!
  The repository fetches the current server row:
  ```sql
  SELECT * FROM <table> WHERE id = $id;
  ```
  Returns a `ConflictEntry` added to `conflicts[]`:
  ```json
  {
    "table": "families",
    "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "server_version": 2,
    "server_data": {
      "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      "version": 2,
      "address_line": "Server authoritative address",
      "updated_at": "2026-09-06T12:00:00.000Z"
    }
  }
  ```

#### 3. `operation: "delete"`
- Soft delete via:
  ```sql
  UPDATE <table>
  SET is_active = false, version = version + 1, sync_seq = nextval('global_sync_seq'), updated_at = NOW()
  WHERE id = $id AND version = $client_version AND is_active = true
  RETURNING id;
  ```
- If row is already `is_active = false`, it returns `"skipped"` (idempotent delete applied).
- If version mismatches, returns `ConflictEntry`.

---

## 6. Monotonic Sequence Tracking (`global_sync_seq`) & Delta Pull

To prevent transferring the entire database on every sync, PostgreSQL maintains a single global monotonic sequence:

```sql
CREATE SEQUENCE public.global_sync_seq START WITH 1 INCREMENT BY 1;
```

### Delta Sequence Mechanics

```
Timeline: Writes to Database
--------------------------------------------------------------------------------------------------->
Time:           T0            T1               T2               T3              T4
Sequence:       seq=100       seq=101          seq=102          seq=103         seq=104
Table:          (Initial)     families (ins)   members (ins)    health (ins)    families (upd)
Row ID:         -             Fam-A            Mem-1            HR-1            Fam-A

Client Watermark:
Client last synced at T0 (last_sync_seq = 100)

Client Sync Request at T5:
POST /api/sync-new with last_sync_seq = 100

Server Delta Query:
SELECT * FROM families       WHERE sync_seq > 100 ORDER BY sync_seq LIMIT 200; -> [ Fam-A (seq=104) ]
SELECT * FROM family_members WHERE sync_seq > 100 ORDER BY sync_seq LIMIT 200; -> [ Mem-1 (seq=102) ]
SELECT * FROM health_records WHERE sync_seq > 100 ORDER BY sync_seq LIMIT 200; -> [ HR-1  (seq=103) ]

Server Response:
new_sync_seq = MAX(100, 104, 102, 103) = 104
```

### Delta Pull Query
For every syncable table (`families`, `family_members`, `health_records`):
```sql
SELECT * FROM <table_name>
WHERE sync_seq > $last_sync_seq
ORDER BY sync_seq ASC
LIMIT 200;
```
The server calculates:
$$\text{new\_sync\_seq} = \max\left(\text{last\_sync\_seq}, \max_{\text{row} \in \Delta}(\text{row.sync\_seq})\right)$$

The mobile client updates its local persistent watermark:
$$\text{client.local\_watermark} \longleftarrow \text{response.new\_sync\_seq}$$

---

## 7. Server-Authoritative Ownership Injection

ASHA workers are assigned specific village sub-areas. A mobile client could theoretically tamper with request payloads to claim households in unauthorized areas.

To prevent this, the sync module **enforces server-authoritative ownership**:

```mermaid
flowchart LR
    A[Client Request with JWT] --> B[authenticateheader]
    B --> C[Extract user.userid]
    C --> D[(Query users & user_area_map)]
    D --> E[AshaContext Resolution<br/>• asha_id<br/>• phc_id<br/>• area_id<br/>• last_modified_by<br/>• last_modified_role]
    E --> F[Injected Directly into SQL Parameterized Queries]
    
    style E fill:#d4edda,stroke:#28a745,stroke-width:2px;
    style F fill:#cce5ff,stroke:#004085,stroke-width:2px;
```

Even if the client payload contains fake `phc_id` or `area_id` fields, the repository **never binds them to SQL parameters**. Instead:
- `phc_id` $\longleftarrow$ `ashaCtx.phc_id`
- `area_id` $\longleftarrow$ `ashaCtx.area_id`
- `asha_id` $\longleftarrow$ `ashaCtx.asha_id`
- `last_modified_by` $\longleftarrow$ `user.userid`
- `last_modified_role` $\longleftarrow$ `user.role`

---

## 8. Response Structure & Client Reconciliation

The server returns HTTP `200 OK` with `SyncResponse`:

```json
{
  "applied": [
    { "table": "families", "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" },
    { "table": "family_members", "id": "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" },
    { "table": "health_records", "id": "3d9f8bde-bb0d-4b2d-9b5d-0b8dfbbd5c0e" }
  ],
  "conflicts": [
    {
      "table": "families",
      "id": "a02ceb4d-1111-4bad-9bdd-2b0d7b3dcb99",
      "server_version": 3,
      "server_data": {
        "id": "a02ceb4d-1111-4bad-9bdd-2b0d7b3dcb99",
        "version": 3,
        "address_line": "Updated by Supervisor",
        "is_active": true
      }
    }
  ],
  "changes": {
    "families": [
      {
        "id": "e88f...01",
        "version": 2,
        "sync_seq": 105,
        "address_line": "Ward 5",
        "is_active": true
      }
    ],
    "family_members": [],
    "health_records": []
  },
  "new_sync_seq": 105
}
```

### Client Reconciliation Steps on Mobile:
1. **Clear Local Dirty Flags**:
   - For all IDs present in `response.applied`, mark local SQLite records as `is_synced = true`.
2. **Handle Conflicts**:
   - For items in `response.conflicts`, overwrite local data with `server_data` or prompt the health worker to review changes.
   - Update local record's version to `server_version`.
3. **Ingest Server Delta (`response.changes`)**:
   - Upsert incoming `families`, `family_members`, and `health_records` into local SQLite.
4. **Advance Watermark**:
   - Save `new_sync_seq` to local secure storage.
   - Used as `last_sync_seq` for the next sync cycle.

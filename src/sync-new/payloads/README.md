# Sync-New Example Payloads Guide

This directory contains reference payloads conforming to the `SyncRequestBody` aggregate schema used by mobile clients (Flutter / SQLite) to sync with the `/api/sync-new` endpoint.

---

## 📁 Available Payloads

| File | Scenario | Description |
| :--- | :--- | :--- |
| [`full_family_insert.json`](./full_family_insert.json) | **Aggregate Insert** | Inserts a new family household along with two family members (head & spouse) and an ANC health record in a single FK-safe batch. |
| [`family_unit_update.json`](./family_unit_update.json) | **Partial Update** | Updates household fields (`head_member_id`, `landmark`), changes a member's phone & next visit date, and records updated ANC visit observations. |
| [`soft_delete_member.json`](./soft_delete_member.json) | **Soft Deletion** | Marks a family member as inactive (`is_active = false`) with `operation: "delete"`. |
| [`pull_only_sync.json`](./pull_only_sync.json) | **Delta Pull Only** | Sends an empty `family_units: []` to fetch all updates from the server where `sync_seq > last_sync_seq`. |

---

## 🚀 Testing with cURL

### 1. Full Family Insert
```bash
curl -X POST http://localhost:5000/api/sync-new \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <YOUR_ACCESS_TOKEN>" \
  -d @src/sync-new/payloads/full_family_insert.json
```

**Expected Response (200 OK):**
```json
{
  "applied": [
    { "table": "families", "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" },
    { "table": "family_members", "id": "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" },
    { "table": "family_members", "id": "2c8e7acd-aafc-4a1c-8a4c-9a7ceacc3adc" },
    { "table": "health_records", "id": "3d9f8bde-bb0d-4b2d-9b5d-0b8dfbbd5c0e" }
  ],
  "conflicts": [],
  "changes": {
    "families": [],
    "family_members": [],
    "health_records": []
  },
  "new_sync_seq": 104
}
```

---

### 2. Family Unit Update
```bash
curl -X POST http://localhost:5000/api/sync-new \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <YOUR_ACCESS_TOKEN>" \
  -d @src/sync-new/payloads/family_unit_update.json
```

---

### 3. Delta Pull Only
```bash
curl -X POST http://localhost:5000/api/sync-new \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <YOUR_ACCESS_TOKEN>" \
  -d @src/sync-new/payloads/pull_only_sync.json
```

---

## 💻 Programmatic TypeScript Import

You can directly import these payloads in unit tests, seeds, or scripts:

```typescript
import {
  exampleFullFamilyInsertPayload,
  exampleFamilyUnitUpdatePayload,
  exampleSoftDeleteMemberPayload,
  examplePullOnlySyncPayload
} from "./src/sync-new/payloads";

console.log(exampleFullFamilyInsertPayload.family_units.length);
```

import pool from "../lib/db";
import { userjwtType } from "../types/userjwt";
import {
  SyncRequestBody,
  SyncResponse,
  SyncPullQuery,
  SyncPullResponse,
  AppliedEntry,
  ConflictEntry,
  AshaContext,
} from "./sync.types";
import {
  fetchAshaData,
  findStoredSyncResponse,
  storeSyncResponse,
  insertFamilySync,
  updateFamilySync,
  deleteFamilySync,
  insertMemberSync,
  updateMemberSync,
  deleteMemberSync,
  insertHealthRecordSync,
  updateHealthRecordSync,
  deleteHealthRecordSync,
  pullAllDeltas,
  pullAreaDeltas,
} from "./sync.repository";

export const processSyncNewService = async (
  body: SyncRequestBody,
  user: userjwtType
): Promise<SyncResponse> => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // ── 1. Idempotency check ─────────────────────────────────────────────────
    const stored = await findStoredSyncResponse(body.request_id, client);
    if (stored) {
      await client.query("ROLLBACK");
      return stored;
    }

    // ── 2. Authoritative context lookup ──────────────────────────────────────
    const ashaRecord = await fetchAshaData(user.userid);
    const ashaCtx: AshaContext = {
      asha_id: ashaRecord.user_id,
      phc_id: ashaRecord.phc_id,
      area_id: ashaRecord.area_id,
      last_modified_by: user.userid,
      last_modified_role: user.role,
    };

    const applied: AppliedEntry[] = [];
    const conflicts: ConflictEntry[] = [];

    // ── 3. Process each FamilySyncUnit in FK-safe aggregate order ─────────────
    for (const unit of body.family_units) {
      // A. Family changes
      if (unit.family) {
        const change = unit.family;
        if (change.operation === "insert") {
          const outcome = await insertFamilySync(change, client, ashaCtx);
          if (outcome === "inserted" || outcome === "skipped") {
            applied.push({ table: "families", id: change.id });
          }
        } else if (change.operation === "update") {
          const outcome = await updateFamilySync(change, client, ashaCtx);
          if (outcome === "updated") {
            applied.push({ table: "families", id: change.id });
          } else {
            conflicts.push(outcome);
          }
        } else if (change.operation === "delete") {
          const outcome = await deleteFamilySync(change, client, ashaCtx);
          if (outcome === "deleted" || outcome === "skipped") {
            applied.push({ table: "families", id: change.id });
          } else {
            conflicts.push(outcome);
          }
        }
      }

      // B. Family Members changes
      if (unit.members && unit.members.length > 0) {
        for (const member of unit.members) {
          if (member.operation === "insert") {
            const outcome = await insertMemberSync(
              member,
              unit.family_id,
              client,
              ashaCtx
            );
            if (outcome === "inserted" || outcome === "skipped") {
              applied.push({ table: "family_members", id: member.id });
            }
          } else if (member.operation === "update") {
            const outcome = await updateMemberSync(member, client, ashaCtx);
            if (outcome === "updated") {
              applied.push({ table: "family_members", id: member.id });
            } else {
              conflicts.push(outcome);
            }
          } else if (member.operation === "delete") {
            const outcome = await deleteMemberSync(member, client, ashaCtx);
            if (outcome === "deleted" || outcome === "skipped") {
              applied.push({ table: "family_members", id: member.id });
            } else {
              conflicts.push(outcome);
            }
          }
        }
      }

      // C. Health Records changes
      if (unit.health_records && unit.health_records.length > 0) {
        for (const hr of unit.health_records) {
          if (hr.operation === "insert") {
            const outcome = await insertHealthRecordSync(
              hr,
              client,
              ashaCtx,
              body.device_id
            );
            if (outcome === "inserted" || outcome === "skipped") {
              applied.push({ table: "health_records", id: hr.id });
            }
          } else if (hr.operation === "update") {
            const outcome = await updateHealthRecordSync(
              hr,
              client,
              ashaCtx,
              body.device_id
            );
            if (outcome === "updated") {
              applied.push({ table: "health_records", id: hr.id });
            } else {
              conflicts.push(outcome);
            }
          } else if (hr.operation === "delete") {
            const outcome = await deleteHealthRecordSync(hr, client, ashaCtx);
            if (outcome === "deleted" || outcome === "skipped") {
              applied.push({ table: "health_records", id: hr.id });
            } else {
              conflicts.push(outcome);
            }
          }
        }
      }
    }

    // ── 4. Delta Pull ────────────────────────────────────────────────────────
    const { changes: deltaChanges, new_sync_seq } = await pullAllDeltas(
      body.last_sync_seq,
      client
    );

    // ── 5. Assemble Response ─────────────────────────────────────────────────
    const response: SyncResponse = {
      applied,
      conflicts,
      changes: deltaChanges,
      new_sync_seq,
    };

    // ── 6. Persist Idempotency ───────────────────────────────────────────────
    await storeSyncResponse(
      body.request_id,
      user.userid,
      body.device_id,
      response,
      client
    );

    await client.query("COMMIT");
    return response;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export const pullSyncService = async (
  query: SyncPullQuery,
  user: userjwtType
): Promise<SyncPullResponse> => {
  const ashaRecord = await fetchAshaData(user.userid);
  const client = await pool.connect();

  try {
    return await pullAreaDeltas(
      ashaRecord.area_id,
      query.last_sync_seq,
      query.limit,
      client
    );
  } finally {
    client.release();
  }
};

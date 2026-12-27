import { PoolClient } from "pg";
import pool from "../lib/db";
import {
  SyncChange,
  FamilyData,
  FamilyMemberData,
  HealthRecordData,
  ConflictEntry,
  DeltaChanges,
  AshaContext,
  AshaDataType,
  SyncResponse,
} from "./sync.types";
import AppError from "../utils/Apperror";

// ─── ASHA Authoritative Ownership Lookup ─────────────────────────────────────

export const fetchAshaData = async (userId: string): Promise<AshaDataType> => {
  const result = await pool.query(
    `
    SELECT 
        u.id AS user_id,
        u.phc_id,
        u.role,
        uam.area_id
    FROM users u
    JOIN user_area_map uam 
        ON u.id = uam.user_id
    WHERE u.id = $1
      AND u.is_active = true
      AND uam.is_active = true
    LIMIT 1
    `,
    [userId]
  );

  if (result.rows.length === 0) {
    throw new AppError(`No active ASHA mapping found for user_id: ${userId}`, 403);
  }

  return result.rows[0];
};

// ─── Idempotency Storage ──────────────────────────────────────────────────────

export const findStoredSyncResponse = async (
  requestId: string,
  client: PoolClient
): Promise<SyncResponse | null> => {
  const result = await client.query(
    `SELECT response_payload FROM sync_requests WHERE request_id = $1`,
    [requestId]
  );
  return (result.rows[0]?.response_payload as SyncResponse) ?? null;
};

export const storeSyncResponse = async (
  requestId: string,
  userId: string,
  deviceId: string,
  responsePayload: SyncResponse,
  client: PoolClient
): Promise<void> => {
  await client.query(
    `INSERT INTO sync_requests (request_id, user_id, device_id, response_payload)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (request_id) DO NOTHING`,
    [requestId, userId, deviceId, JSON.stringify(responsePayload)]
  );
};

// ─── Family Entity Queries ───────────────────────────────────────────────────

export const insertFamilySync = async (
  change: SyncChange<FamilyData>,
  client: PoolClient,
  asha: AshaContext
): Promise<"inserted" | "skipped"> => {
  const data = change.data;
  const metadata = change.metadata;

  const query = `
    INSERT INTO families (
      id, phc_id, area_id, asha_id,
      head_member_id, address_line, landmark,
      version, workflow_status, is_active,
      device_created_at, device_updated_at, last_modified_device,
      last_modified_by, last_modified_role,
      sync_seq, created_at, updated_at, synced_at
    ) VALUES (
      $1, $2, $3, $4,
      $5, $6, $7,
      $8, 'draft', true,
      COALESCE($9, NOW()), COALESCE($10, NOW()), $11,
      $12, $13,
      nextval('global_sync_seq'), NOW(), NOW(), NOW()
    )
    ON CONFLICT (id) DO NOTHING
    RETURNING id;
  `;

  const values = [
    change.id,
    asha.phc_id,
    asha.area_id,
    asha.asha_id,
    data.head_member_id ?? null,
    data.address_line ?? null,
    data.landmark ?? null,
    change.version,
    metadata?.device_created_at ?? null,
    metadata?.device_updated_at ?? null,
    metadata?.last_modified_device ?? null,
    asha.last_modified_by,
    asha.last_modified_role,
  ];

  const result = await client.query(query, values);
  return result.rowCount && result.rowCount > 0 ? "inserted" : "skipped";
};

export const updateFamilySync = async (
  change: SyncChange<FamilyData>,
  client: PoolClient,
  asha: AshaContext
): Promise<"updated" | ConflictEntry> => {
  const data = change.data;
  const metadata = change.metadata;

  const setClauses: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (data.head_member_id !== undefined) {
    setClauses.push(`head_member_id = $${idx++}`);
    values.push(data.head_member_id);
  }
  if (data.address_line !== undefined) {
    setClauses.push(`address_line = $${idx++}`);
    values.push(data.address_line);
  }
  if (data.landmark !== undefined) {
    setClauses.push(`landmark = $${idx++}`);
    values.push(data.landmark);
  }

  setClauses.push(`last_modified_by = $${idx++}`);
  values.push(asha.last_modified_by);

  setClauses.push(`last_modified_role = $${idx++}`);
  values.push(asha.last_modified_role);

  if (metadata?.last_modified_device !== undefined) {
    setClauses.push(`last_modified_device = $${idx++}`);
    values.push(metadata.last_modified_device);
  }

  if (metadata?.device_updated_at !== undefined) {
    setClauses.push(`device_updated_at = $${idx++}`);
    values.push(metadata.device_updated_at);
  }

  setClauses.push(`version = version + 1`);
  setClauses.push(`sync_seq = nextval('global_sync_seq')`);
  setClauses.push(`updated_at = NOW()`);
  setClauses.push(`synced_at = NOW()`);

  values.push(change.id);
  const idIdx = idx++;
  values.push(change.version);
  const verIdx = idx++;

  const query = `
    UPDATE families
    SET ${setClauses.join(", ")}
    WHERE id = $${idIdx}
      AND version = $${verIdx}
      AND is_active = true
    RETURNING id;
  `;

  const result = await client.query(query, values);
  if (result.rowCount && result.rowCount > 0) {
    return "updated";
  }

  const current = await client.query(
    `SELECT * FROM families WHERE id = $1`,
    [change.id]
  );

  if (current.rows.length === 0) {
    return {
      table: "families",
      id: change.id,
      server_version: 0,
      server_data: {},
    };
  }

  return {
    table: "families",
    id: change.id,
    server_version: current.rows[0].version as number,
    server_data: current.rows[0],
  };
};

export const deleteFamilySync = async (
  change: SyncChange<FamilyData>,
  client: PoolClient,
  asha: AshaContext
): Promise<"deleted" | "skipped" | ConflictEntry> => {
  const metadata = change.metadata;
  const result = await client.query(
    `UPDATE families
     SET
       is_active = false,
       version = version + 1,
       last_modified_by = $1,
       last_modified_role = $2,
       last_modified_device = $3,
       updated_at = NOW(),
       synced_at = NOW(),
       sync_seq = nextval('global_sync_seq')
     WHERE id = $4
       AND version = $5
       AND is_active = true
     RETURNING id`,
    [
      asha.last_modified_by,
      asha.last_modified_role,
      metadata?.last_modified_device ?? null,
      change.id,
      change.version,
    ]
  );

  if (result.rowCount && result.rowCount > 0) {
    return "deleted";
  }

  const existing = await client.query(
    `SELECT * FROM families WHERE id = $1`,
    [change.id]
  );

  if (existing.rows.length === 0 || existing.rows[0].is_active === false) {
    return "skipped";
  }

  return {
    table: "families",
    id: change.id,
    server_version: existing.rows[0].version as number,
    server_data: existing.rows[0],
  };
};

// ─── Family Member Entity Queries ────────────────────────────────────────────

export const insertMemberSync = async (
  change: SyncChange<FamilyMemberData>,
  defaultFamilyId: string,
  client: PoolClient,
  asha: AshaContext
): Promise<"inserted" | "skipped"> => {
  const data = change.data;
  const metadata = change.metadata;
  const familyId = data.family_id ?? defaultFamilyId;

  const query = `
    INSERT INTO family_members (
      id, family_id, name, gender, relation, dob,
      adhar_number, phone, next_visit_date,
      is_alive, version, workflow_status, is_active,
      device_created_at, device_updated_at, last_modified_device,
      last_modified_by, last_modified_role,
      sync_seq, created_at, updated_at, synced_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9,
      true, $10, 'draft', true,
      COALESCE($11, NOW()), COALESCE($12, NOW()), $13,
      $14, $15,
      nextval('global_sync_seq'), NOW(), NOW(), NOW()
    )
    ON CONFLICT (id) DO NOTHING
    RETURNING id;
  `;

  const values = [
    change.id,
    familyId,
    data.name ?? "",
    data.gender ?? null,
    data.relation ?? null,
    data.dob ?? null,
    data.adhar_number ?? null,
    data.phone ?? null,
    data.next_visit_date ?? null,
    change.version,
    metadata?.device_created_at ?? null,
    metadata?.device_updated_at ?? null,
    metadata?.last_modified_device ?? null,
    asha.last_modified_by,
    asha.last_modified_role,
  ];

  const result = await client.query(query, values);
  return result.rowCount && result.rowCount > 0 ? "inserted" : "skipped";
};

export const updateMemberSync = async (
  change: SyncChange<FamilyMemberData>,
  client: PoolClient,
  asha: AshaContext
): Promise<"updated" | ConflictEntry> => {
  const data = change.data;
  const metadata = change.metadata;

  const setClauses: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (data.name !== undefined) {
    setClauses.push(`name = $${idx++}`);
    values.push(data.name);
  }
  if (data.gender !== undefined) {
    setClauses.push(`gender = $${idx++}`);
    values.push(data.gender);
  }
  if (data.relation !== undefined) {
    setClauses.push(`relation = $${idx++}`);
    values.push(data.relation);
  }
  if (data.dob !== undefined) {
    setClauses.push(`dob = $${idx++}`);
    values.push(data.dob);
  }
  if (data.adhar_number !== undefined) {
    setClauses.push(`adhar_number = $${idx++}`);
    values.push(data.adhar_number);
  }
  if (data.phone !== undefined) {
    setClauses.push(`phone = $${idx++}`);
    values.push(data.phone);
  }
  if (data.next_visit_date !== undefined) {
    setClauses.push(`next_visit_date = $${idx++}`);
    values.push(data.next_visit_date);
  }

  setClauses.push(`last_modified_by = $${idx++}`);
  values.push(asha.last_modified_by);

  setClauses.push(`last_modified_role = $${idx++}`);
  values.push(asha.last_modified_role);

  if (metadata?.last_modified_device !== undefined) {
    setClauses.push(`last_modified_device = $${idx++}`);
    values.push(metadata.last_modified_device);
  }
  if (metadata?.device_updated_at !== undefined) {
    setClauses.push(`device_updated_at = $${idx++}`);
    values.push(metadata.device_updated_at);
  }

  setClauses.push(`version = version + 1`);
  setClauses.push(`sync_seq = nextval('global_sync_seq')`);
  setClauses.push(`updated_at = NOW()`);
  setClauses.push(`synced_at = NOW()`);

  values.push(change.id);
  const idIdx = idx++;
  values.push(change.version);
  const verIdx = idx++;

  const query = `
    UPDATE family_members
    SET ${setClauses.join(", ")}
    WHERE id = $${idIdx}
      AND version = $${verIdx}
      AND is_active = true
    RETURNING id;
  `;

  const result = await client.query(query, values);
  if (result.rowCount && result.rowCount > 0) {
    return "updated";
  }

  const current = await client.query(
    `SELECT * FROM family_members WHERE id = $1`,
    [change.id]
  );

  if (current.rows.length === 0) {
    return {
      table: "family_members",
      id: change.id,
      server_version: 0,
      server_data: {},
    };
  }

  return {
    table: "family_members",
    id: change.id,
    server_version: current.rows[0].version as number,
    server_data: current.rows[0],
  };
};

export const deleteMemberSync = async (
  change: SyncChange<FamilyMemberData>,
  client: PoolClient,
  asha: AshaContext
): Promise<"deleted" | "skipped" | ConflictEntry> => {
  const metadata = change.metadata;
  const result = await client.query(
    `UPDATE family_members
     SET
       is_active = false,
       version = version + 1,
       last_modified_by = $1,
       last_modified_role = $2,
       last_modified_device = $3,
       updated_at = NOW(),
       synced_at = NOW(),
       sync_seq = nextval('global_sync_seq')
     WHERE id = $4
       AND version = $5
       AND is_active = true
     RETURNING id`,
    [
      asha.last_modified_by,
      asha.last_modified_role,
      metadata?.last_modified_device ?? null,
      change.id,
      change.version,
    ]
  );

  if (result.rowCount && result.rowCount > 0) {
    return "deleted";
  }

  const existing = await client.query(
    `SELECT * FROM family_members WHERE id = $1`,
    [change.id]
  );

  if (existing.rows.length === 0 || existing.rows[0].is_active === false) {
    return "skipped";
  }

  return {
    table: "family_members",
    id: change.id,
    server_version: existing.rows[0].version as number,
    server_data: existing.rows[0],
  };
};

// ─── Health Record Entity Queries ────────────────────────────────────────────

export const insertHealthRecordSync = async (
  change: SyncChange<HealthRecordData>,
  client: PoolClient,
  asha: AshaContext,
  deviceId: string
): Promise<"inserted" | "skipped"> => {
  const data = change.data;
  const metadata = change.metadata;

  const query = `
    INSERT INTO health_records (
      id, phc_id, area_id, member_id, asha_id,
      visit_type, data_json,
      version, workflow_status, is_active,
      device_id, device_created_at, device_updated_at, last_modified_device,
      last_modified_by, last_modified_role,
      sync_seq, created_at, updated_at, synced_at
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7,
      $8, 'draft', true,
      $9, COALESCE($10, NOW()), COALESCE($11, NOW()), $12,
      $13, $14,
      nextval('global_sync_seq'), NOW(), NOW(), NOW()
    )
    ON CONFLICT (id) DO NOTHING
    RETURNING id;
  `;

  const values = [
    change.id,
    asha.phc_id,
    asha.area_id,
    data.member_id,
    asha.asha_id,
    data.visit_type,
    JSON.stringify(data.data_json ?? {}),
    change.version,
    deviceId,
    metadata?.device_created_at ?? null,
    metadata?.device_updated_at ?? null,
    metadata?.last_modified_device ?? null,
    asha.last_modified_by,
    asha.last_modified_role,
  ];

  const result = await client.query(query, values);
  return result.rowCount && result.rowCount > 0 ? "inserted" : "skipped";
};

export const updateHealthRecordSync = async (
  change: SyncChange<HealthRecordData>,
  client: PoolClient,
  asha: AshaContext,
  deviceId: string
): Promise<"updated" | ConflictEntry> => {
  const data = change.data;
  const metadata = change.metadata;

  const setClauses: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (data.visit_type !== undefined) {
    setClauses.push(`visit_type = $${idx++}`);
    values.push(data.visit_type);
  }
  if (data.data_json !== undefined) {
    setClauses.push(`data_json = $${idx++}`);
    values.push(JSON.stringify(data.data_json));
  }

  setClauses.push(`device_id = $${idx++}`);
  values.push(deviceId);

  setClauses.push(`last_modified_by = $${idx++}`);
  values.push(asha.last_modified_by);

  setClauses.push(`last_modified_role = $${idx++}`);
  values.push(asha.last_modified_role);

  if (metadata?.last_modified_device !== undefined) {
    setClauses.push(`last_modified_device = $${idx++}`);
    values.push(metadata.last_modified_device);
  }
  if (metadata?.device_updated_at !== undefined) {
    setClauses.push(`device_updated_at = $${idx++}`);
    values.push(metadata.device_updated_at);
  }

  setClauses.push(`version = version + 1`);
  setClauses.push(`sync_seq = nextval('global_sync_seq')`);
  setClauses.push(`updated_at = NOW()`);
  setClauses.push(`synced_at = NOW()`);

  values.push(change.id);
  const idIdx = idx++;
  values.push(change.version);
  const verIdx = idx++;

  const query = `
    UPDATE health_records
    SET ${setClauses.join(", ")}
    WHERE id = $${idIdx}
      AND version = $${verIdx}
      AND is_active = true
    RETURNING id;
  `;

  const result = await client.query(query, values);
  if (result.rowCount && result.rowCount > 0) {
    return "updated";
  }

  const current = await client.query(
    `SELECT * FROM health_records WHERE id = $1`,
    [change.id]
  );

  if (current.rows.length === 0) {
    return {
      table: "health_records",
      id: change.id,
      server_version: 0,
      server_data: {},
    };
  }

  return {
    table: "health_records",
    id: change.id,
    server_version: current.rows[0].version as number,
    server_data: current.rows[0],
  };
};

export const deleteHealthRecordSync = async (
  change: SyncChange<HealthRecordData>,
  client: PoolClient,
  asha: AshaContext
): Promise<"deleted" | "skipped" | ConflictEntry> => {
  const metadata = change.metadata;
  const result = await client.query(
    `UPDATE health_records
     SET
       is_active = false,
       version = version + 1,
       last_modified_by = $1,
       last_modified_role = $2,
       last_modified_device = $3,
       updated_at = NOW(),
       synced_at = NOW(),
       sync_seq = nextval('global_sync_seq')
     WHERE id = $4
       AND version = $5
       AND is_active = true
     RETURNING id`,
    [
      asha.last_modified_by,
      asha.last_modified_role,
      metadata?.last_modified_device ?? null,
      change.id,
      change.version,
    ]
  );

  if (result.rowCount && result.rowCount > 0) {
    return "deleted";
  }

  const existing = await client.query(
    `SELECT * FROM health_records WHERE id = $1`,
    [change.id]
  );

  if (existing.rows.length === 0 || existing.rows[0].is_active === false) {
    return "skipped";
  }

  return {
    table: "health_records",
    id: change.id,
    server_version: existing.rows[0].version as number,
    server_data: existing.rows[0],
  };
};

// ─── Delta Pull ──────────────────────────────────────────────────────────────

const DELTA_LIMIT = 200;

const pullTableDelta = async (
  table: string,
  lastSyncSeq: number,
  client: PoolClient
): Promise<Record<string, unknown>[]> => {
  try {
    const result = await client.query(
      `SELECT * FROM ${table}
       WHERE sync_seq > $1
       ORDER BY sync_seq
       LIMIT $2`,
      [lastSyncSeq, DELTA_LIMIT]
    );
    return result.rows;
  } catch (error) {
    return [];
  }
};

export const pullAllDeltas = async (
  lastSyncSeq: number,
  client: PoolClient
): Promise<{ changes: DeltaChanges; new_sync_seq: number }> => {
  const [families, family_members, health_records] = await Promise.all([
    pullTableDelta("families", lastSyncSeq, client),
    pullTableDelta("family_members", lastSyncSeq, client),
    pullTableDelta("health_records", lastSyncSeq, client),
  ]);

  const allRows = [...families, ...family_members, ...health_records];
  const new_sync_seq = allRows.reduce((max, row) => {
    const seq = typeof row.sync_seq === "number" ? row.sync_seq : Number(row.sync_seq ?? 0);
    return seq > max ? seq : max;
  }, lastSyncSeq);

  return {
    changes: {
      families,
      family_members,
      health_records,
    },
    new_sync_seq,
  };
};

// ─── Area-Scoped Delta Pull ──────────────────────────────────────────────────

const toSyncSeqNumber = (row: Record<string, unknown>): number => {
  return typeof row.sync_seq === "number"
    ? row.sync_seq
    : Number(row.sync_seq ?? 0);
};

export const pullAreaDeltas = async (
  areaId: string,
  lastSyncSeq: number,
  limit: number,
  client: PoolClient
): Promise<{
  changes: DeltaChanges;
  new_sync_seq: number;
  server_sync_seq?: number;
  has_more: boolean;
}> => {
  const fetchLimit = limit + 1;

  const [familiesRes, membersRes, healthRes, seqRes] = await Promise.all([
    client.query(
      `SELECT * FROM families
       WHERE area_id = $1 AND sync_seq > $2
       ORDER BY sync_seq ASC
       LIMIT $3`,
      [areaId, lastSyncSeq, fetchLimit]
    ),
    client.query(
      `SELECT fm.* FROM family_members fm
       JOIN families f ON fm.family_id = f.id
       WHERE f.area_id = $1 AND fm.sync_seq > $2
       ORDER BY fm.sync_seq ASC
       LIMIT $3`,
      [areaId, lastSyncSeq, fetchLimit]
    ),
    client.query(
      `SELECT * FROM health_records
       WHERE area_id = $1 AND sync_seq > $2
       ORDER BY sync_seq ASC
       LIMIT $3`,
      [areaId, lastSyncSeq, fetchLimit]
    ),
    client
      .query(
        `SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS server_sync_seq
         FROM global_sync_seq`
      )
      .catch(() => ({ rows: [] })),
  ]);

  type TaggedRow = {
    table: "families" | "family_members" | "health_records";
    seq: number;
    row: Record<string, unknown>;
  };

  const combined: TaggedRow[] = [
    ...familiesRes.rows.map((row) => ({
      table: "families" as const,
      seq: toSyncSeqNumber(row),
      row,
    })),
    ...membersRes.rows.map((row) => ({
      table: "family_members" as const,
      seq: toSyncSeqNumber(row),
      row,
    })),
    ...healthRes.rows.map((row) => ({
      table: "health_records" as const,
      seq: toSyncSeqNumber(row),
      row,
    })),
  ].sort((a, b) => a.seq - b.seq);

  const has_more = combined.length > limit;
  const page = has_more ? combined.slice(0, limit) : combined;

  const families: Record<string, unknown>[] = [];
  const family_members: Record<string, unknown>[] = [];
  const health_records: Record<string, unknown>[] = [];

  for (const item of page) {
    if (item.table === "families") {
      families.push(item.row);
    } else if (item.table === "family_members") {
      family_members.push(item.row);
    } else {
      health_records.push(item.row);
    }
  }

  const new_sync_seq =
    page.length > 0 ? page[page.length - 1].seq : lastSyncSeq;

  const rawServerSeq = seqRes.rows[0]?.server_sync_seq;
  const server_sync_seq =
    rawServerSeq !== undefined && rawServerSeq !== null
      ? Number(rawServerSeq)
      : undefined;

  return {
    changes: {
      families,
      family_members,
      health_records,
    },
    new_sync_seq,
    ...(server_sync_seq !== undefined ? { server_sync_seq } : {}),
    has_more,
  };
};

// ─── Domain Entity Base Types ────────────────────────────────────────────────

export interface FamilyData {
  head_member_id?: string | null;
  address_line?: string | null;
  landmark?: string | null;
}

export interface FamilyMemberData {
  family_id: string;
  name: string;
  gender: string;
  relation: string;
  dob?: string | null;
  adhar_number?: string | null;
  phone?: string | null;
  next_visit_date?: string | null;
}

export interface HealthRecordData {
  member_id: string;
  visit_type: string;
  data_json: Record<string, unknown>;
}

// ─── Metadata & Operation Types ──────────────────────────────────────────────

export interface DeviceMetadata {
  device_created_at?: string | null;
  device_updated_at?: string | null;
  last_modified_device?: string | null;
}

export type SyncOperation = "insert" | "update" | "delete";

/**
 * Generic sync change representation.
 * - Insert: requires the full entity data shape T.
 * - Update: supports partial fields Partial<T> for field-level updates.
 * - Delete: data object can be empty {}.
 */
export interface SyncChange<T> {
  id: string;                         // Client-generated UUID
  operation: SyncOperation;
  version: number;                    // Client's current known version
  data: Partial<T>;                   // Partial payload allows field-specific updates
  metadata?: DeviceMetadata;
}

// ─── Family Aggregate Sync Unit ──────────────────────────────────────────────

export interface FamilySyncUnit {
  family_id: string;                                   // Root identifier
  family?: SyncChange<FamilyData>;                     // Optional: only if family root modified
  members?: SyncChange<FamilyMemberData>[];            // Optional: array of member modifications
  health_records?: SyncChange<HealthRecordData>[];     // Optional: array of health record modifications
}

// ─── Sync Request Body ───────────────────────────────────────────────────────

export interface SyncRequestBody {
  request_id: string;                                 // For idempotency tracking
  device_id: string;
  last_sync_seq: number;                              // Global watermark sequence from client
  family_units: FamilySyncUnit[];                     // Batched aggregate changes
}

// ─── Outcomes & Server Conflict Types ────────────────────────────────────────

export type SyncTable = "families" | "family_members" | "health_records";

export interface AppliedEntry {
  table: SyncTable;
  id: string;
}

export interface ConflictEntry {
  table: SyncTable;
  id: string;
  server_version: number;
  server_data: Record<string, unknown>;
}

// ─── Pull Deltas & Final Response ────────────────────────────────────────────

export interface DeltaChanges {
  families: Record<string, unknown>[];
  family_members: Record<string, unknown>[];
  health_records: Record<string, unknown>[];
}

export interface SyncResponse {
  applied: AppliedEntry[];
  conflicts: ConflictEntry[];
  changes: DeltaChanges;
  new_sync_seq: number;
}

export interface SyncPullQuery {
  last_sync_seq: number;
  limit: number;
}

export interface SyncPullResponse {
  changes: DeltaChanges;
  new_sync_seq: number;
  server_sync_seq?: number;
  has_more: boolean;
}

// ─── Server Context & Auth Mapping ───────────────────────────────────────────

export interface AshaContext {
  asha_id: string;
  phc_id: string;
  area_id: string;
  last_modified_by: string;
  last_modified_role: string;
}

export interface AshaDataType {
  user_id: string;
  phc_id: string;
  area_id: string;
  role: string;
}
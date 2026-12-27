import { z } from "zod";

export const DeviceMetadataSchema = z.object({
  device_created_at: z.string().datetime().nullable().optional(),
  device_updated_at: z.string().datetime().nullable().optional(),
  last_modified_device: z.string().nullable().optional(),
}).optional();

export const SyncOperationSchema = z.enum(["insert", "update", "delete"]);

export const FamilyDataSchema = z.object({
   address_line: z.string().nullable().optional(),
  landmark: z.string().nullable().optional(),
}).partial();

export const FamilyMemberDataSchema = z.object({
  family_id: z.string().uuid().optional(),
  name: z.string().min(1).optional(),
  gender: z.enum(["male", "female", "other"]).nullable().optional(),
  relation: z.enum([
    "head",
    "spouse",
    "son",
    "daughter",
    "father",
    "mother",
    "grandparent",
    "other",
  ]).nullable().optional(),
  dob: z.string().nullable().optional(),
  adhar_number: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  next_visit_date: z.string().nullable().optional(),
}).partial();

export const HealthRecordDataSchema = z.object({
  member_id: z.string().uuid().optional(),
  visit_type: z.enum(["general", "anc", "pnc", "immunization", "nutrition"]).optional(),
  data_json: z.record(z.string(), z.unknown()).optional(),
}).partial();

export const FamilySyncChangeSchema = z.object({
  id: z.string().uuid("Family ID must be a valid UUID"),
  operation: SyncOperationSchema,
  version: z.number().int().nonnegative("Version must be non-negative integer"),
  data: FamilyDataSchema.default({}),
  metadata: DeviceMetadataSchema,
});

export const MemberSyncChangeSchema = z.object({
  id: z.string().uuid("Member ID must be a valid UUID"),
  operation: SyncOperationSchema,
  version: z.number().int().nonnegative("Version must be non-negative integer"),
  data: FamilyMemberDataSchema.default({}),
  metadata: DeviceMetadataSchema,
});

export const HealthRecordSyncChangeSchema = z.object({
  id: z.string().uuid("Health Record ID must be a valid UUID"),
  operation: SyncOperationSchema,
  version: z.number().int().nonnegative("Version must be non-negative integer"),
  data: HealthRecordDataSchema.default({}),
  metadata: DeviceMetadataSchema,
});

export const FamilySyncUnitSchema = z.object({
  family_id: z.string().uuid("Family ID in unit must be a valid UUID"),
  family: FamilySyncChangeSchema.optional(),
  members: z.array(MemberSyncChangeSchema).optional(),
  health_records: z.array(HealthRecordSyncChangeSchema).optional(),
});

export const SyncRequestSchema = z.object({
  request_id: z.string().uuid("request_id must be a valid UUID"),
  device_id: z.string().min(1, "device_id is required"),
  last_sync_seq: z.number().int().nonnegative("last_sync_seq must be non-negative integer"),
  family_units: z.array(FamilySyncUnitSchema).default([]),
});

export type ValidatedSyncRequestBody = z.infer<typeof SyncRequestSchema>;

export const SyncPullQuerySchema = z.object({
  last_sync_seq: z.coerce
    .number()
    .int("last_sync_seq must be an integer")
    .nonnegative("last_sync_seq must be non-negative integer")
    .default(0),
  limit: z.coerce
    .number()
    .int("limit must be an integer")
    .positive("limit must be a positive integer")
    .max(1000, "limit must not exceed 1000")
    .default(200),
});

export type ValidatedSyncPullQuery = z.infer<typeof SyncPullQuerySchema>;

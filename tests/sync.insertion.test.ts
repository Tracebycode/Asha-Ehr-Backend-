import request from "supertest";
import { PoolClient } from "pg";
import pool from "../src/lib/db";
import app from "../src/app";
import * as jwtUtil from "../src/utils/jwt";
import {
  SyncRequestSchema,
  FamilySyncChangeSchema,
  MemberSyncChangeSchema,
  HealthRecordSyncChangeSchema,
  FamilySyncUnitSchema,
} from "../src/sync-new/sync.schema";
import {
  insertFamilySync,
  insertMemberSync,
  insertHealthRecordSync,
  storeSyncResponse,
  findStoredSyncResponse,
  fetchAshaData,
  pullAllDeltas,
} from "../src/sync-new/sync.repository";
import { processSyncNewService } from "../src/sync-new/sync.service";
import {
  SyncRequestBody,
  AshaContext,
  SyncChange,
  FamilyData,
  FamilyMemberData,
  HealthRecordData,
} from "../src/sync-new/sync.types";
import { userjwtType } from "../src/types/userjwt";
import fullFamilyInsertJson from "../src/sync-new/payloads/full_family_insert.json";

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock("../src/lib/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

jest.mock("../src/utils/jwt", () => ({
  __esModule: true,
  verifyAccessToken: jest.fn(),
}));

describe("Sync-New Module: Payload Validation & Database Insertion Edge Cases", () => {
  const mockAshaCtx: AshaContext = {
    asha_id: "u-11111111-1111-1111-1111-111111111111",
    phc_id: "p-22222222-2222-2222-2222-222222222222",
    area_id: "a-33333333-3333-3333-3333-333333333333",
    last_modified_by: "u-11111111-1111-1111-1111-111111111111",
    last_modified_role: "asha",
  };

  const mockUserJwt: userjwtType = {
    userid: mockAshaCtx.asha_id,
    role: "asha",
    phc_id: mockAshaCtx.phc_id,
  };

  let mockClient: {
    query: jest.Mock;
    release: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = {
      query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [] }),
      release: jest.fn(),
    };
    (pool.connect as jest.Mock).mockResolvedValue(mockClient);
    (jwtUtil.verifyAccessToken as jest.Mock).mockReturnValue(mockUserJwt);
  });

  // ═════════════════════════════════════════════════════════════════════════════
  // 1. PAYLOAD STRUCTURE & SCHEMA EDGE CASES
  // ═════════════════════════════════════════════════════════════════════════════
  describe("1. Payload Structure & Schema Validation Edge Cases", () => {
    const validFamilyId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
    const validMemberId = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
    const validHealthRecordId = "3d9f8bde-bb0d-4b2d-9b5d-0b8dfbbd5c0e";
    const validRequestId = "f47ac10b-58cc-4372-a567-0e02b2c3d479";

    it("1.1 should successfully validate a complete realistic full-family insert payload", () => {
      const result = SyncRequestSchema.safeParse(fullFamilyInsertJson);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.request_id).toBe("f47ac10b-58cc-4372-a567-0e02b2c3d479");
        expect(result.data.family_units[0].family?.operation).toBe("insert");
        expect(result.data.family_units[0].members?.length).toBe(2);
        expect(result.data.family_units[0].health_records?.length).toBe(1);
      }
    });

    it("1.2 should accept minimal insertion payload with default values", () => {
      const minimalPayload = {
        request_id: validRequestId,
        device_id: "dev-min-1",
        last_sync_seq: 0,
        family_units: [
          {
            family_id: validFamilyId,
            family: {
              id: validFamilyId,
              operation: "insert",
              version: 0,
              data: {},
            },
          },
        ],
      };

      const result = SyncRequestSchema.safeParse(minimalPayload);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.family_units[0].family?.version).toBe(0);
        expect(result.data.family_units[0].family?.data).toEqual({});
      }
    });

    it("1.3 should accept explicit null for all nullable fields in Member, Family, and HealthRecord", () => {
      const payloadWithNulls = {
        request_id: validRequestId,
        device_id: "tab-01",
        last_sync_seq: 0,
        family_units: [
          {
            family_id: validFamilyId,
            family: {
              id: validFamilyId,
              operation: "insert",
              version: 1,
              data: {
                head_member_id: null,
                address_line: null,
                landmark: null,
              },
              metadata: {
                device_created_at: null,
                device_updated_at: null,
                last_modified_device: null,
              },
            },
            members: [
              {
                id: validMemberId,
                operation: "insert",
                version: 1,
                data: {
                  family_id: validFamilyId,
                  gender: null,
                  relation: null,
                  dob: null,
                  adhar_number: null,
                  phone: null,
                  next_visit_date: null,
                },
                metadata: {
                  device_created_at: null,
                  device_updated_at: null,
                  last_modified_device: null,
                },
              },
            ],
            health_records: [
              {
                id: validHealthRecordId,
                operation: "insert",
                version: 1,
                data: {
                  member_id: validMemberId,
                  visit_type: "general",
                  data_json: {},
                },
              },
            ],
          },
        ],
      };

      const result = SyncRequestSchema.safeParse(payloadWithNulls);
      expect(result.success).toBe(true);
    });

    it("1.4 should accept all permitted gender enum values: male, female, other, null", () => {
      const genders = ["male", "female", "other", null] as const;
      for (const gender of genders) {
        const res = MemberSyncChangeSchema.safeParse({
          id: validMemberId,
          operation: "insert",
          version: 1,
          data: { gender },
        });
        expect(res.success).toBe(true);
      }
    });

    it("1.5 should accept all permitted relation enum values", () => {
      const relations = [
        "head",
        "spouse",
        "son",
        "daughter",
        "father",
        "mother",
        "grandparent",
        "other",
        null,
      ] as const;

      for (const relation of relations) {
        const res = MemberSyncChangeSchema.safeParse({
          id: validMemberId,
          operation: "insert",
          version: 1,
          data: { relation },
        });
        expect(res.success).toBe(true);
      }
    });

    it("1.6 should accept all permitted visit_type enum values", () => {
      const visitTypes = ["general", "anc", "pnc", "immunization", "nutrition"] as const;
      for (const visit_type of visitTypes) {
        const res = HealthRecordSyncChangeSchema.safeParse({
          id: validHealthRecordId,
          operation: "insert",
          version: 1,
          data: { visit_type },
        });
        expect(res.success).toBe(true);
      }
    });

    it("1.7 should accept deeply nested and complex data_json objects in HealthRecord", () => {
      const complexData = {
        vitals: { systolic: 120, diastolic: 80, pulse: 72 },
        medications: [{ name: "Paracetamol", dosage: "500mg", times: ["morning", "night"] }],
        flags: { high_risk: false, follow_up: true },
        history: ["fever", "cough"],
      };

      const res = HealthRecordSyncChangeSchema.safeParse({
        id: validHealthRecordId,
        operation: "insert",
        version: 1,
        data: {
          member_id: validMemberId,
          visit_type: "general",
          data_json: complexData,
        },
      });

      expect(res.success).toBe(true);
    });

    // ── Edge Cases: Invalid Payloads ──────────────────────────────────────────

    it("1.8 should reject non-UUID identifiers across all levels", () => {
      // Invalid request_id
      expect(
        SyncRequestSchema.safeParse({
          request_id: "not-a-valid-uuid",
          device_id: "dev-1",
          last_sync_seq: 0,
          family_units: [],
        }).success
      ).toBe(false);

      // Invalid family id
      expect(
        FamilySyncChangeSchema.safeParse({
          id: "12345",
          operation: "insert",
          version: 1,
          data: {},
        }).success
      ).toBe(false);

      // Invalid member id
      expect(
        MemberSyncChangeSchema.safeParse({
          id: "m-invalid-uuid",
          operation: "insert",
          version: 1,
          data: {},
        }).success
      ).toBe(false);

      // Invalid health record id
      expect(
        HealthRecordSyncChangeSchema.safeParse({
          id: "hr-bad-uuid",
          operation: "insert",
          version: 1,
          data: {},
        }).success
      ).toBe(false);

      // Invalid head_member_id (in family data)
      expect(
        FamilySyncChangeSchema.safeParse({
          id: validFamilyId,
          operation: "insert",
          version: 1,
          data: { head_member_id: "non-uuid-head" },
        }).success
      ).toBe(false);
    });

    it("1.9 should reject negative and non-integer version numbers", () => {
      expect(
        FamilySyncChangeSchema.safeParse({
          id: validFamilyId,
          operation: "insert",
          version: -1,
          data: {},
        }).success
      ).toBe(false);

      expect(
        FamilySyncChangeSchema.safeParse({
          id: validFamilyId,
          operation: "insert",
          version: 1.5,
          data: {},
        }).success
      ).toBe(false);
    });

    it("1.10 should reject negative and non-integer last_sync_seq", () => {
      expect(
        SyncRequestSchema.safeParse({
          request_id: validRequestId,
          device_id: "dev-1",
          last_sync_seq: -1,
          family_units: [],
        }).success
      ).toBe(false);

      expect(
        SyncRequestSchema.safeParse({
          request_id: validRequestId,
          device_id: "dev-1",
          last_sync_seq: 3.14,
          family_units: [],
        }).success
      ).toBe(false);
    });

    it("1.11 should reject unsupported operation strings", () => {
      const invalidOps = ["create", "upsert", "patch", "INSERT", ""];
      for (const operation of invalidOps) {
        const res = FamilySyncChangeSchema.safeParse({
          id: validFamilyId,
          operation,
          version: 1,
          data: {},
        });
        expect(res.success).toBe(false);
      }
    });

    it("1.12 should reject invalid gender values", () => {
      const invalidGenders = ["unknown", "M", "F", "boy", "girl"];
      for (const gender of invalidGenders) {
        const res = MemberSyncChangeSchema.safeParse({
          id: validMemberId,
          operation: "insert",
          version: 1,
          data: { gender },
        });
        expect(res.success).toBe(false);
      }
    });

    it("1.13 should reject invalid relation values", () => {
      const invalidRelations = ["uncle", "aunt", "cousin", "friend", "neighbor"];
      for (const relation of invalidRelations) {
        const res = MemberSyncChangeSchema.safeParse({
          id: validMemberId,
          operation: "insert",
          version: 1,
          data: { relation },
        });
        expect(res.success).toBe(false);
      }
    });

    it("1.14 should reject invalid visit_type values", () => {
      const invalidVisits = ["cardiology", "dental", "emergency", "surgery", ""];
      for (const visit_type of invalidVisits) {
        const res = HealthRecordSyncChangeSchema.safeParse({
          id: validHealthRecordId,
          operation: "insert",
          version: 1,
          data: { visit_type },
        });
        expect(res.success).toBe(false);
      }
    });

    it("1.15 should reject empty device_id string", () => {
      const res = SyncRequestSchema.safeParse({
        request_id: validRequestId,
        device_id: "",
        last_sync_seq: 0,
        family_units: [],
      });
      expect(res.success).toBe(false);
    });

    it("1.16 should reject invalid datetime strings in device metadata", () => {
      const invalidDates = ["2026-99-99", "yesterday", "12/31/2026", "invalid-date"];
      for (const dt of invalidDates) {
        const res = FamilySyncChangeSchema.safeParse({
          id: validFamilyId,
          operation: "insert",
          version: 1,
          data: {},
          metadata: { device_created_at: dt },
        });
        expect(res.success).toBe(false);
      }
    });

    it("1.17 should reject non-object data_json in health records", () => {
      const invalidJsonData = ["not-an-object", 12345, true, ["array", "item"]];
      for (const data_json of invalidJsonData) {
        const res = HealthRecordSyncChangeSchema.safeParse({
          id: validHealthRecordId,
          operation: "insert",
          version: 1,
          data: {
            member_id: validMemberId,
            visit_type: "general",
            data_json: data_json as any,
          },
        });
        expect(res.success).toBe(false);
      }
    });

    it("1.18 should accept and validate multiple family units in a single request", () => {
      const unit1 = {
        family_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
        family: {
          id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
          operation: "insert",
          version: 1,
          data: { address_line: "Unit 1" },
        },
      };
      const unit2 = {
        family_id: "8c2deb4d-4b7d-5bad-abdd-3b0d7b3dcb7e",
        family: {
          id: "8c2deb4d-4b7d-5bad-abdd-3b0d7b3dcb7e",
          operation: "insert",
          version: 1,
          data: { address_line: "Unit 2" },
        },
      };

      const res = SyncRequestSchema.safeParse({
        request_id: validRequestId,
        device_id: "tab-multi",
        last_sync_seq: 10,
        family_units: [unit1, unit2],
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.family_units.length).toBe(2);
      }
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  // 2. DATABASE INSERTION & REPOSITORY EDGE CASES
  // ═════════════════════════════════════════════════════════════════════════════
  describe("2. Database Insertion & Repository Layer Edge Cases", () => {
    const familyId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
    const memberId = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
    const healthRecordId = "3d9f8bde-bb0d-4b2d-9b5d-0b8dfbbd5c0e";

    describe("Family Insertion (insertFamilySync)", () => {
      it("2.1 should perform successful family insert with all 13 bound parameters", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: familyId }] });

        const change: SyncChange<FamilyData> = {
          id: familyId,
          operation: "insert",
          version: 1,
          data: {
            head_member_id: memberId,
            address_line: "House 10, Road 5",
            landmark: "Near Banyan Tree",
          },
          metadata: {
            device_created_at: "2026-09-06T10:15:30.000Z",
            device_updated_at: "2026-09-06T10:15:30.000Z",
            last_modified_device: "tab-asha-west-102",
          },
        };

        const result = await insertFamilySync(change, mockClient as unknown as PoolClient, mockAshaCtx);
        expect(result).toBe("inserted");

        expect(mockClient.query).toHaveBeenCalledTimes(1);
        const [sql, values] = mockClient.query.mock.calls[0];

        expect(sql).toContain("INSERT INTO families");
        expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
        expect(sql).toContain("workflow_status, is_active");
        expect(sql).toContain("RETURNING id");

        // Assert exact value bindings
        expect(values).toHaveLength(13);
        expect(values[0]).toBe(familyId);
        expect(values[1]).toBe(mockAshaCtx.phc_id);
        expect(values[2]).toBe(mockAshaCtx.area_id);
        expect(values[3]).toBe(mockAshaCtx.asha_id);
        expect(values[4]).toBe(memberId);
        expect(values[5]).toBe("House 10, Road 5");
        expect(values[6]).toBe("Near Banyan Tree");
        expect(values[7]).toBe(1); // version
        expect(values[8]).toBe("2026-09-06T10:15:30.000Z");
        expect(values[9]).toBe("2026-09-06T10:15:30.000Z");
        expect(values[10]).toBe("tab-asha-west-102");
        expect(values[11]).toBe(mockAshaCtx.last_modified_by);
        expect(values[12]).toBe(mockAshaCtx.last_modified_role);
      });

      it("2.2 should handle minimal family insert with undefined fields binding as null", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: familyId }] });

        const change: SyncChange<FamilyData> = {
          id: familyId,
          operation: "insert",
          version: 1,
          data: {},
        };

        const result = await insertFamilySync(change, mockClient as unknown as PoolClient, mockAshaCtx);
        expect(result).toBe("inserted");

        const [, values] = mockClient.query.mock.calls[0];
        expect(values[4]).toBeNull(); // head_member_id
        expect(values[5]).toBeNull(); // address_line
        expect(values[6]).toBeNull(); // landmark
        expect(values[8]).toBeNull(); // device_created_at
        expect(values[9]).toBeNull(); // device_updated_at
        expect(values[10]).toBeNull(); // last_modified_device
      });

      it("2.3 should return 'skipped' on primary key conflict (idempotency)", async () => {
        // ON CONFLICT (id) DO NOTHING returns rowCount: 0 when row already exists
        mockClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

        const change: SyncChange<FamilyData> = {
          id: familyId,
          operation: "insert",
          version: 1,
          data: { address_line: "Existing Family" },
        };

        const result = await insertFamilySync(change, mockClient as unknown as PoolClient, mockAshaCtx);
        expect(result).toBe("skipped");
      });

      it("2.4 should propagate database error when family insert fails", async () => {
        mockClient.query.mockRejectedValueOnce(new Error("DB connection terminated"));

        const change: SyncChange<FamilyData> = {
          id: familyId,
          operation: "insert",
          version: 1,
          data: {},
        };

        await expect(
          insertFamilySync(change, mockClient as unknown as PoolClient, mockAshaCtx)
        ).rejects.toThrow("DB connection terminated");
      });
    });

    describe("Family Member Insertion (insertMemberSync)", () => {
      it("2.5 should perform successful member insert with explicit family_id and demographics", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: memberId }] });

        const change: SyncChange<FamilyMemberData> = {
          id: memberId,
          operation: "insert",
          version: 1,
          data: {
            family_id: familyId,
            name: "Sunita Sharma",
            gender: "female",
            relation: "head",
            dob: "1994-03-22",
            adhar_number: "548912349876",
            phone: "9876543210",
            next_visit_date: "2026-09-20",
          },
          metadata: {
            device_created_at: "2026-09-06T10:18:00.000Z",
            device_updated_at: "2026-09-06T10:18:00.000Z",
            last_modified_device: "tab-asha-west-102",
          },
        };

        const result = await insertMemberSync(
          change,
          "default-fallback-id",
          mockClient as unknown as PoolClient,
          mockAshaCtx
        );

        expect(result).toBe("inserted");
        expect(mockClient.query).toHaveBeenCalledTimes(1);
        const [sql, values] = mockClient.query.mock.calls[0];

        expect(sql).toContain("INSERT INTO family_members");
        expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
        expect(values).toHaveLength(15);
        expect(values[0]).toBe(memberId);
        expect(values[1]).toBe(familyId); // Uses explicit family_id
        expect(values[2]).toBe("Sunita Sharma");
        expect(values[3]).toBe("female");
        expect(values[4]).toBe("head");
        expect(values[5]).toBe("1994-03-22");
        expect(values[6]).toBe("548912349876");
        expect(values[7]).toBe("9876543210");
        expect(values[8]).toBe("2026-09-20");
        expect(values[9]).toBe(1); // version
        expect(values[10]).toBe("2026-09-06T10:18:00.000Z");
        expect(values[11]).toBe("2026-09-06T10:18:00.000Z");
        expect(values[12]).toBe("tab-asha-west-102");
        expect(values[13]).toBe(mockAshaCtx.last_modified_by);
        expect(values[14]).toBe(mockAshaCtx.last_modified_role);
      });

      it("2.6 should inherit defaultFamilyId when data.family_id is omitted", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: memberId }] });

        const change: SyncChange<FamilyMemberData> = {
          id: memberId,
          operation: "insert",
          version: 1,
          data: {
            name: "Rajesh Sharma",
          },
        };

        const defaultFamilyId = "unit-family-fallback-id";
        const result = await insertMemberSync(
          change,
          defaultFamilyId,
          mockClient as unknown as PoolClient,
          mockAshaCtx
        );

        expect(result).toBe("inserted");
        const [, values] = mockClient.query.mock.calls[0];
        expect(values[1]).toBe(defaultFamilyId);
        expect(values[2]).toBe("Rajesh Sharma");
        expect(values[3]).toBeNull(); // gender
        expect(values[6]).toBeNull(); // adhar_number
      });

      it("2.7 should handle minimal member data defaulting name to empty string and demographics to null", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: memberId }] });

        const change: SyncChange<FamilyMemberData> = {
          id: memberId,
          operation: "insert",
          version: 1,
          data: {},
        };

        const result = await insertMemberSync(
          change,
          familyId,
          mockClient as unknown as PoolClient,
          mockAshaCtx
        );

        expect(result).toBe("inserted");
        const [, values] = mockClient.query.mock.calls[0];
        expect(values[2]).toBe(""); // name defaults to empty string
        expect(values[3]).toBeNull(); // gender
        expect(values[4]).toBeNull(); // relation
        expect(values[5]).toBeNull(); // dob
        expect(values[6]).toBeNull(); // adhar_number
        expect(values[7]).toBeNull(); // phone
        expect(values[8]).toBeNull(); // next_visit_date
      });

      it("2.8 should return 'skipped' on duplicate member insertion (conflict idempotency)", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

        const change: SyncChange<FamilyMemberData> = {
          id: memberId,
          operation: "insert",
          version: 1,
          data: { name: "Existing Member" },
        };

        const result = await insertMemberSync(
          change,
          familyId,
          mockClient as unknown as PoolClient,
          mockAshaCtx
        );

        expect(result).toBe("skipped");
      });

      it("2.9 should propagate database error when member insert fails", async () => {
        mockClient.query.mockRejectedValueOnce(new Error("FK violation on family_id"));

        const change: SyncChange<FamilyMemberData> = {
          id: memberId,
          operation: "insert",
          version: 1,
          data: { name: "Member" },
        };

        await expect(
          insertMemberSync(change, familyId, mockClient as unknown as PoolClient, mockAshaCtx)
        ).rejects.toThrow("FK violation on family_id");
      });
    });

    describe("Health Record Insertion (insertHealthRecordSync)", () => {
      it("2.10 should perform successful health record insert with JSON stringified data_json and deviceId", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: healthRecordId }] });

        const clinicalJson = {
          gestational_age_weeks: 24,
          systolic_bp: 118,
          diastolic_bp: 78,
          high_risk_flag: false,
          notes: "Normal progression",
        };

        const change: SyncChange<HealthRecordData> = {
          id: healthRecordId,
          operation: "insert",
          version: 1,
          data: {
            member_id: memberId,
            visit_type: "anc",
            data_json: clinicalJson,
          },
          metadata: {
            device_created_at: "2026-09-06T10:25:00.000Z",
            device_updated_at: "2026-09-06T10:25:00.000Z",
            last_modified_device: "tab-asha-west-102",
          },
        };

        const result = await insertHealthRecordSync(
          change,
          mockClient as unknown as PoolClient,
          mockAshaCtx,
          "tab-asha-west-102"
        );

        expect(result).toBe("inserted");
        expect(mockClient.query).toHaveBeenCalledTimes(1);
        const [sql, values] = mockClient.query.mock.calls[0];

        expect(sql).toContain("INSERT INTO health_records");
        expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
        expect(values).toHaveLength(14);
        expect(values[0]).toBe(healthRecordId);
        expect(values[1]).toBe(mockAshaCtx.phc_id);
        expect(values[2]).toBe(mockAshaCtx.area_id);
        expect(values[3]).toBe(memberId);
        expect(values[4]).toBe(mockAshaCtx.asha_id);
        expect(values[5]).toBe("anc");
        expect(values[6]).toBe(JSON.stringify(clinicalJson));
        expect(values[7]).toBe(1); // version
        expect(values[8]).toBe("tab-asha-west-102"); // device_id
        expect(values[9]).toBe("2026-09-06T10:25:00.000Z");
        expect(values[10]).toBe("2026-09-06T10:25:00.000Z");
        expect(values[11]).toBe("tab-asha-west-102");
        expect(values[12]).toBe(mockAshaCtx.last_modified_by);
        expect(values[13]).toBe(mockAshaCtx.last_modified_role);
      });

      it("2.11 should default data_json to stringified '{}' when data_json is undefined", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: healthRecordId }] });

        const change: SyncChange<HealthRecordData> = {
          id: healthRecordId,
          operation: "insert",
          version: 1,
          data: {
            member_id: memberId,
            visit_type: "general",
          },
        };

        const result = await insertHealthRecordSync(
          change,
          mockClient as unknown as PoolClient,
          mockAshaCtx,
          "dev-1"
        );

        expect(result).toBe("inserted");
        const [, values] = mockClient.query.mock.calls[0];
        expect(values[6]).toBe(JSON.stringify({}));
      });

      it("2.12 should return 'skipped' on duplicate health record insert (idempotency)", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

        const change: SyncChange<HealthRecordData> = {
          id: healthRecordId,
          operation: "insert",
          version: 1,
          data: { member_id: memberId, visit_type: "immunization" },
        };

        const result = await insertHealthRecordSync(
          change,
          mockClient as unknown as PoolClient,
          mockAshaCtx,
          "dev-1"
        );

        expect(result).toBe("skipped");
      });

      it("2.13 should propagate database error when health record insert fails", async () => {
        mockClient.query.mockRejectedValueOnce(new Error("Disk full error"));

        const change: SyncChange<HealthRecordData> = {
          id: healthRecordId,
          operation: "insert",
          version: 1,
          data: { member_id: memberId, visit_type: "anc" },
        };

        await expect(
          insertHealthRecordSync(change, mockClient as unknown as PoolClient, mockAshaCtx, "dev-1")
        ).rejects.toThrow("Disk full error");
      });
    });

    describe("Sync Request Response Persistence (storeSyncResponse)", () => {
      it("2.14 should insert cached response into sync_requests table with ON CONFLICT DO NOTHING", async () => {
        mockClient.query.mockResolvedValueOnce({ rowCount: 1 });

        const sampleResponse = {
          applied: [{ table: "families" as const, id: familyId }],
          conflicts: [],
          changes: { families: [], family_members: [], health_records: [] },
          new_sync_seq: 100,
        };

        await storeSyncResponse(
          "req-store-1",
          mockAshaCtx.asha_id,
          "dev-store-1",
          sampleResponse,
          mockClient as unknown as PoolClient
        );

        expect(mockClient.query).toHaveBeenCalledWith(
          expect.stringContaining("INSERT INTO sync_requests"),
          ["req-store-1", mockAshaCtx.asha_id, "dev-store-1", JSON.stringify(sampleResponse)]
        );
      });
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  // 3. SERVICE TRANSACTION ORCHESTRATION & EDGE CASES
  // ═════════════════════════════════════════════════════════════════════════════
  describe("3. Service Transaction Orchestration & Insertion Edge Cases", () => {
    const setupDbMocks = (storedResponse: any = null, overrides: {
      familyInsertResult?: any;
      memberInsertResult?: any;
      healthRecordInsertResult?: any;
      familyInsertError?: Error;
      memberInsertError?: Error;
      healthRecordInsertError?: Error;
      storeResponseError?: Error;
    } = {}) => {
      mockClient.query.mockImplementation(async (sql: string, params?: unknown[]) => {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes("FROM sync_requests WHERE request_id")) {
          return { rows: storedResponse ? [{ response_payload: storedResponse }] : [] };
        }
        if (sql.includes("INSERT INTO families")) {
          if (overrides.familyInsertError) throw overrides.familyInsertError;
          return overrides.familyInsertResult ?? { rowCount: 1, rows: [{ id: params?.[0] }] };
        }
        if (sql.includes("INSERT INTO family_members")) {
          if (overrides.memberInsertError) throw overrides.memberInsertError;
          return overrides.memberInsertResult ?? { rowCount: 1, rows: [{ id: params?.[0] }] };
        }
        if (sql.includes("INSERT INTO health_records")) {
          if (overrides.healthRecordInsertError) throw overrides.healthRecordInsertError;
          return overrides.healthRecordInsertResult ?? { rowCount: 1, rows: [{ id: params?.[0] }] };
        }
        if (
          sql.includes("SELECT * FROM families") ||
          sql.includes("SELECT * FROM family_members") ||
          sql.includes("SELECT * FROM health_records")
        ) {
          return { rows: [] };
        }
        if (sql.includes("INSERT INTO sync_requests")) {
          if (overrides.storeResponseError) throw overrides.storeResponseError;
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 1, rows: [] };
      });
    };

    beforeEach(() => {
      // Mock fetchAshaData directly in pool
      (pool.query as jest.Mock).mockResolvedValue({
        rows: [
          {
            user_id: mockAshaCtx.asha_id,
            phc_id: mockAshaCtx.phc_id,
            role: "asha",
            area_id: mockAshaCtx.area_id,
          },
        ],
      });
    });

    it("3.1 should successfully process full aggregate insert payload in FK-safe order inside transaction", async () => {
      setupDbMocks();

      const result = await processSyncNewService(
        fullFamilyInsertJson as unknown as SyncRequestBody,
        mockUserJwt
      );

      // Verify transaction boundary
      expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
      expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
      expect(mockClient.release).toHaveBeenCalled();

      // Verify applied output contains all inserted entities in order
      expect(result.applied).toEqual([
        { table: "families", id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" },
        { table: "family_members", id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" },
        { table: "family_members", id: "2c8e7acd-aafc-4a1c-8a4c-9a7ceacc3adc" },
        { table: "health_records", id: "3d9f8bde-bb0d-4b2d-9b5d-0b8dfbbd5c0e" },
      ]);
      expect(result.conflicts).toEqual([]);
    });

    it("3.2 should handle idempotency cache hit by rolling back immediately and returning stored response", async () => {
      const storedPayload = {
        applied: [{ table: "families" as const, id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" }],
        conflicts: [],
        changes: { families: [], family_members: [], health_records: [] },
        new_sync_seq: 42,
      };

      setupDbMocks(storedPayload);

      const result = await processSyncNewService(
        fullFamilyInsertJson as unknown as SyncRequestBody,
        mockUserJwt
      );

      expect(result).toEqual(storedPayload);
      expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
      expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClient.release).toHaveBeenCalled();

      // Ensure no insert queries were executed
      const calls = mockClient.query.mock.calls.map((call) => call[0]);
      expect(calls.some((sql: string) => typeof sql === "string" && sql.includes("INSERT INTO families"))).toBe(false);
    });

    it("3.3 should rollback transaction and release client when family insertion throws DB error", async () => {
      setupDbMocks(null, { familyInsertError: new Error("Database write failure") });

      await expect(
        processSyncNewService(fullFamilyInsertJson as unknown as SyncRequestBody, mockUserJwt)
      ).rejects.toThrow("Database write failure");

      expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
      expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClient.release).toHaveBeenCalled();
    });

    it("3.4 should rollback transaction atomically if family insert succeeds but member insert throws DB error", async () => {
      setupDbMocks(null, { memberInsertError: new Error("Unique constraint violation") });

      await expect(
        processSyncNewService(fullFamilyInsertJson as unknown as SyncRequestBody, mockUserJwt)
      ).rejects.toThrow("Unique constraint violation");

      expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClient.query).not.toHaveBeenCalledWith("COMMIT");
      expect(mockClient.release).toHaveBeenCalled();
    });

    it("3.5 should rollback transaction if health record insert throws DB error", async () => {
      setupDbMocks(null, { healthRecordInsertError: new Error("Health record syntax error") });

      await expect(
        processSyncNewService(fullFamilyInsertJson as unknown as SyncRequestBody, mockUserJwt)
      ).rejects.toThrow("Health record syntax error");

      expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClient.release).toHaveBeenCalled();
    });

    it("3.6 should gracefully treat skipped duplicate inserts as applied without throwing", async () => {
      // Simulate conflict: rowCount: 0 (ON CONFLICT DO NOTHING returns 0 rows)
      setupDbMocks(null, {
        familyInsertResult: { rowCount: 0, rows: [] },
        memberInsertResult: { rowCount: 0, rows: [] },
      });

      const result = await processSyncNewService(
        fullFamilyInsertJson as unknown as SyncRequestBody,
        mockUserJwt
      );

      expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
      expect(result.applied).toHaveLength(4);
      expect(result.conflicts).toHaveLength(0);
    });

    it("3.7 should process multiple family units sequentially within a single atomic transaction", async () => {
      setupDbMocks();

      const multiUnitPayload: SyncRequestBody = {
        request_id: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
        device_id: "dev-multi",
        last_sync_seq: 0,
        family_units: [
          {
            family_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            family: {
              id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
              operation: "insert",
              version: 1,
              data: { address_line: "Family Unit 1" },
            },
          },
          {
            family_id: "8c2deb4d-4b7d-5bad-abdd-3b0d7b3dcb7e",
            family: {
              id: "8c2deb4d-4b7d-5bad-abdd-3b0d7b3dcb7e",
              operation: "insert",
              version: 1,
              data: { address_line: "Family Unit 2" },
            },
          },
        ],
      };

      const result = await processSyncNewService(multiUnitPayload, mockUserJwt);

      expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
      expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
      expect(result.applied).toEqual([
        { table: "families", id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" },
        { table: "families", id: "8c2deb4d-4b7d-5bad-abdd-3b0d7b3dcb7e" },
      ]);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  // 4. HTTP CONTROLLER INTEGRATION & ERROR EDGE CASES
  // ═════════════════════════════════════════════════════════════════════════════
  describe("4. HTTP Controller Integration & Edge Cases (POST /api/sync-new)", () => {
    it("4.1 should return HTTP 200 with applied records for valid insertion payload", async () => {
      // Mock ASHA lookup in pool.query
      (pool.query as jest.Mock).mockResolvedValueOnce({
        rows: [
          {
            user_id: mockAshaCtx.asha_id,
            phc_id: mockAshaCtx.phc_id,
            role: "asha",
            area_id: mockAshaCtx.area_id,
          },
        ],
      });

      mockClient.query.mockImplementation(async (sql: string, params?: unknown[]) => {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes("FROM sync_requests WHERE request_id")) {
          return { rows: [] };
        }
        if (
          sql.includes("INSERT INTO families") ||
          sql.includes("INSERT INTO family_members") ||
          sql.includes("INSERT INTO health_records")
        ) {
          return { rowCount: 1, rows: [{ id: params?.[0] }] };
        }
        if (
          sql.includes("SELECT * FROM families") ||
          sql.includes("SELECT * FROM family_members") ||
          sql.includes("SELECT * FROM health_records")
        ) {
          return { rows: [] };
        }
        if (sql.includes("INSERT INTO sync_requests")) {
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 1, rows: [] };
      });

      const res = await request(app)
        .post("/api/sync-new")
        .set("Authorization", "Bearer valid-token")
        .send(fullFamilyInsertJson);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty("applied");
      expect(res.body).toHaveProperty("conflicts");
      expect(res.body).toHaveProperty("changes");
      expect(res.body).toHaveProperty("new_sync_seq");
      expect(res.body.applied).toHaveLength(4);
    });

    it("4.2 should return HTTP 400 when payload has corrupted non-UUID id", async () => {
      const corruptedPayload = {
        ...fullFamilyInsertJson,
        request_id: "corrupted-id",
      };

      const res = await request(app)
        .post("/api/sync-new")
        .set("Authorization", "Bearer valid-token")
        .send(corruptedPayload);

      expect(res.status).toBe(400);
      expect(res.body.message).toContain("request_id must be a valid UUID");
    });

    it("4.3 should return HTTP 400 when missing device_id", async () => {
      const corruptedPayload = {
        ...fullFamilyInsertJson,
        device_id: "",
      };

      const res = await request(app)
        .post("/api/sync-new")
        .set("Authorization", "Bearer valid-token")
        .send(corruptedPayload);

      expect(res.status).toBe(400);
      expect(res.body.message).toContain("device_id is required");
    });

    it("4.4 should return HTTP 400 when payload contains negative version in member change", async () => {
      const payloadWithNegativeVersion = {
        ...fullFamilyInsertJson,
        family_units: [
          {
            family_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            members: [
              {
                id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
                operation: "insert",
                version: -1,
                data: { name: "Negative" },
              },
            ],
          },
        ],
      };

      const res = await request(app)
        .post("/api/sync-new")
        .set("Authorization", "Bearer valid-token")
        .send(payloadWithNegativeVersion);

      expect(res.status).toBe(400);
      expect(res.body.message).toContain("Version must be non-negative integer");
    });

    it("4.5 should return HTTP 403 when user has no active ASHA mapping in user_area_map", async () => {
      // Mock ASHA lookup in pool.query returning 0 rows
      (pool.query as jest.Mock).mockResolvedValueOnce({ rows: [] });

      // Idempotency check returns null
      mockClient.query.mockResolvedValueOnce({ rows: [] });

      const res = await request(app)
        .post("/api/sync-new")
        .set("Authorization", "Bearer valid-token")
        .send(fullFamilyInsertJson);

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("No active ASHA mapping found");
    });
  });
});

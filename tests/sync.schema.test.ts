import {
  SyncRequestSchema,
  FamilySyncUnitSchema,
  FamilySyncChangeSchema,
  MemberSyncChangeSchema,
  HealthRecordSyncChangeSchema,
} from "../src/sync-new/sync.schema";

describe("Sync Schema Validation", () => {
  const validFamilyId = "b2c3d4e5-f6a7-4b9c-8d1e-2f3a4b5c6d7e";
  const validMemberId = "c3d4e5f6-a7b8-490d-9e2f-3a4b5c6d7e8f";
  const validHealthRecordId = "d4e5f6a7-b89c-4d1e-af3a-4b5c6d7e8f9a";
  const validRequestId = "a1b2c3d4-e5f6-4a8b-9c0d-1e2f3a4b5c6d";

  describe("FamilySyncChangeSchema", () => {
    it("should accept valid family insert change", () => {
      const payload = {
        id: validFamilyId,
        operation: "insert",
        version: 1,
        data: {
          address_line: "123 Village Road",
          landmark: "Near Temple",
        },
        metadata: {
          device_created_at: new Date().toISOString(),
          last_modified_device: "tab-01",
        },
      };

      const result = FamilySyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.id).toBe(validFamilyId);
        expect(result.data.operation).toBe("insert");
      }
    });

    it("should reject invalid operation", () => {
      const payload = {
        id: validFamilyId,
        operation: "archive", // invalid operation
        version: 1,
        data: {},
      };

      const result = FamilySyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("should reject non-uuid id", () => {
      const payload = {
        id: "not-a-uuid",
        operation: "insert",
        version: 1,
        data: {},
      };

      const result = FamilySyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });
  });

  describe("MemberSyncChangeSchema", () => {
    it("should accept valid member insert change", () => {
      const payload = {
        id: validMemberId,
        operation: "insert",
        version: 1,
        data: {
          family_id: validFamilyId,
          name: "Anita Sharma",
          gender: "female",
          relation: "mother",
          dob: "1990-05-15",
          phone: "9876543210",
        },
      };

      const result = MemberSyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(true);
    });

    it("should reject invalid gender value", () => {
      const payload = {
        id: validMemberId,
        operation: "update",
        version: 2,
        data: {
          gender: "unknown", // not male | female | other
        },
      };

      const result = MemberSyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("should reject invalid relation value", () => {
      const payload = {
        id: validMemberId,
        operation: "update",
        version: 2,
        data: {
          relation: "neighbor", // invalid relation
        },
      };

      const result = MemberSyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });
  });

  describe("HealthRecordSyncChangeSchema", () => {
    it("should accept valid health record insert change", () => {
      const payload = {
        id: validHealthRecordId,
        operation: "insert",
        version: 1,
        data: {
          member_id: validMemberId,
          visit_type: "anc",
          data_json: {
            blood_pressure: "120/80",
            hemoglobin: 11.5,
          },
        },
      };

      const result = HealthRecordSyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(true);
    });

    it("should reject invalid visit_type", () => {
      const payload = {
        id: validHealthRecordId,
        operation: "insert",
        version: 1,
        data: {
          member_id: validMemberId,
          visit_type: "emergency", // not one of general | anc | pnc | immunization | nutrition
          data_json: {},
        },
      };

      const result = HealthRecordSyncChangeSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });
  });

  describe("FamilySyncUnitSchema & SyncRequestSchema", () => {
    it("should validate full aggregate payload with family, members and health records", () => {
      const requestPayload = {
        request_id: validRequestId,
        device_id: "device-asha-101",
        last_sync_seq: 450,
        family_units: [
          {
            family_id: validFamilyId,
            family: {
              id: validFamilyId,
              operation: "insert",
              version: 1,
              data: {
                address_line: "Ward 3, Village A",
                landmark: "Near Well",
              },
            },
            members: [
              {
                id: validMemberId,
                operation: "insert",
                version: 1,
                data: {
                  family_id: validFamilyId,
                  name: "Geeta Kumari",
                  gender: "female",
                  relation: "head",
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
                  data_json: { weight: 55 },
                },
              },
            ],
          },
        ],
      };

      const result = SyncRequestSchema.safeParse(requestPayload);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.family_units.length).toBe(1);
        expect(result.data.family_units[0].family?.operation).toBe("insert");
        expect(result.data.family_units[0].members?.length).toBe(1);
        expect(result.data.family_units[0].health_records?.length).toBe(1);
      }
    });

    it("should accept empty family_units array", () => {
      const requestPayload = {
        request_id: validRequestId,
        device_id: "device-asha-101",
        last_sync_seq: 100,
        family_units: [],
      };

      const result = SyncRequestSchema.safeParse(requestPayload);
      expect(result.success).toBe(true);
    });

    it("should reject negative last_sync_seq", () => {
      const requestPayload = {
        request_id: validRequestId,
        device_id: "device-asha-101",
        last_sync_seq: -1,
        family_units: [],
      };

      const result = SyncRequestSchema.safeParse(requestPayload);
      expect(result.success).toBe(false);
    });

    it("should reject empty device_id", () => {
      const requestPayload = {
        request_id: validRequestId,
        device_id: "",
        last_sync_seq: 0,
        family_units: [],
      };

      const result = SyncRequestSchema.safeParse(requestPayload);
      expect(result.success).toBe(false);
    });

    it("should successfully validate all sample payloads in payloads/ directory", async () => {
      const { allExamplePayloads } = await import("../src/sync-new/payloads");
      for (const [name, payload] of Object.entries(allExamplePayloads)) {
        const result = SyncRequestSchema.safeParse(payload);
        expect(result.success).toBe(true);
      }
    });
  });
});

import { PoolClient } from "pg";
import pool from "../src/lib/db";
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
} from "../src/sync-new/sync.repository";
import { AshaContext, SyncChange } from "../src/sync-new/sync.types";

jest.mock("../src/lib/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
  },
}));

describe("Sync Repository Unit Tests", () => {
  const ashaCtx: AshaContext = {
    asha_id: "u-11111111-1111-1111-1111-111111111111",
    phc_id: "p-22222222-2222-2222-2222-222222222222",
    area_id: "a-33333333-3333-3333-3333-333333333333",
    last_modified_by: "u-11111111-1111-1111-1111-111111111111",
    last_modified_role: "asha",
  };

  let mockClient: { query: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = {
      query: jest.fn(),
    };
  });

  describe("fetchAshaData", () => {
    it("should return asha data when active user and area map exist", async () => {
      (pool.query as jest.Mock).mockResolvedValueOnce({
        rows: [
          {
            user_id: ashaCtx.asha_id,
            phc_id: ashaCtx.phc_id,
            role: "asha",
            area_id: ashaCtx.area_id,
          },
        ],
      });

      const result = await fetchAshaData(ashaCtx.asha_id);
      expect(result.user_id).toBe(ashaCtx.asha_id);
      expect(result.phc_id).toBe(ashaCtx.phc_id);
      expect(result.area_id).toBe(ashaCtx.area_id);
    });

    it("should throw AppError 403 when no active ASHA mapping is found", async () => {
      (pool.query as jest.Mock).mockResolvedValueOnce({ rows: [] });

      await expect(fetchAshaData("unknown-user")).rejects.toThrow(
        "No active ASHA mapping found"
      );
    });
  });

  describe("findStoredSyncResponse & storeSyncResponse", () => {
    it("should return stored response if found", async () => {
      const storedPayload = {
        applied: [],
        conflicts: [],
        changes: { families: [], family_members: [], health_records: [] },
        new_sync_seq: 50,
      };

      mockClient.query.mockResolvedValueOnce({
        rows: [{ response_payload: storedPayload }],
      });

      const result = await findStoredSyncResponse(
        "req-1",
        mockClient as unknown as PoolClient
      );
      expect(result).toEqual(storedPayload);
    });

    it("should return null if not found", async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [] });

      const result = await findStoredSyncResponse(
        "req-2",
        mockClient as unknown as PoolClient
      );
      expect(result).toBeNull();
    });

    it("should call INSERT into sync_requests", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1 });

      await storeSyncResponse(
        "req-3",
        "u-1",
        "dev-1",
        {
          applied: [],
          conflicts: [],
          changes: { families: [], family_members: [], health_records: [] },
          new_sync_seq: 1,
        },
        mockClient as unknown as PoolClient
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO sync_requests"),
        expect.any(Array)
      );
    });
  });

  describe("Families - insert, update, delete", () => {
    it("insertFamilySync returns 'inserted' when rowCount > 0", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "f-1" }] });

      const change: SyncChange<any> = {
        id: "f-1",
        operation: "insert",
        version: 1,
        data: { address_line: "Main Rd" },
      };

      const outcome = await insertFamilySync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(outcome).toBe("inserted");
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO families"),
        expect.any(Array)
      );
    });

    it("insertFamilySync returns 'skipped' on conflict idempotency", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      const change: SyncChange<any> = {
        id: "f-1",
        operation: "insert",
        version: 1,
        data: {},
      };

      const outcome = await insertFamilySync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(outcome).toBe("skipped");
    });

    it("updateFamilySync returns 'updated' when version matches", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1 });

      const change: SyncChange<any> = {
        id: "f-1",
        operation: "update",
        version: 1,
        data: { address_line: "Updated Rd" },
      };

      const outcome = await updateFamilySync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(outcome).toBe("updated");
    });

    it("updateFamilySync returns ConflictEntry when version mismatches", async () => {
      // UPDATE returns 0 rows
      mockClient.query.mockResolvedValueOnce({ rowCount: 0 });
      // SELECT current row returns version 2
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: "f-1", version: 2, address_line: "Server Version" }],
      });

      const change: SyncChange<any> = {
        id: "f-1",
        operation: "update",
        version: 1,
        data: { address_line: "Stale update" },
      };

      const outcome = await updateFamilySync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(typeof outcome).toBe("object");
      if (typeof outcome === "object") {
        expect(outcome.table).toBe("families");
        expect(outcome.id).toBe("f-1");
        expect(outcome.server_version).toBe(2);
      }
    });

    it("deleteFamilySync returns 'deleted' when version matches", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1 });

      const change: SyncChange<any> = {
        id: "f-1",
        operation: "delete",
        version: 2,
        data: {},
      };

      const outcome = await deleteFamilySync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(outcome).toBe("deleted");
    });
  });

  describe("Family Members - insert, update, delete", () => {
    it("insertMemberSync uses defaultFamilyId if not in data", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "m-1" }] });

      const change: SyncChange<any> = {
        id: "m-1",
        operation: "insert",
        version: 1,
        data: { name: "Ramesh" },
      };

      const outcome = await insertMemberSync(
        change,
        "f-default",
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(outcome).toBe("inserted");
      const passedValues = mockClient.query.mock.calls[0][1];
      expect(passedValues[1]).toBe("f-default"); // family_id
    });

    it("updateMemberSync returns 'updated' when version matches", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1 });

      const change: SyncChange<any> = {
        id: "m-1",
        operation: "update",
        version: 1,
        data: { name: "Ramesh Kumar" },
      };

      const outcome = await updateMemberSync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx
      );
      expect(outcome).toBe("updated");
    });
  });

  describe("Health Records - insert, update, delete", () => {
    it("insertHealthRecordSync inserts with JSON.stringify data_json", async () => {
      mockClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "hr-1" }] });

      const change: SyncChange<any> = {
        id: "hr-1",
        operation: "insert",
        version: 1,
        data: {
          member_id: "m-1",
          visit_type: "anc",
          data_json: { bp: "120/80" },
        },
      };

      const outcome = await insertHealthRecordSync(
        change,
        mockClient as unknown as PoolClient,
        ashaCtx,
        "dev-100"
      );
      expect(outcome).toBe("inserted");
      const passedValues = mockClient.query.mock.calls[0][1];
      expect(passedValues[6]).toBe(JSON.stringify({ bp: "120/80" }));
    });
  });

  describe("pullAllDeltas", () => {
    it("should query all 3 tables and compute new_sync_seq", async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [{ id: "f-1", sync_seq: 105 }] })
        .mockResolvedValueOnce({ rows: [{ id: "m-1", sync_seq: 110 }] })
        .mockResolvedValueOnce({ rows: [{ id: "hr-1", sync_seq: 95 }] });

      const result = await pullAllDeltas(100, mockClient as unknown as PoolClient);
      expect(result.changes.families.length).toBe(1);
      expect(result.changes.family_members.length).toBe(1);
      expect(result.changes.health_records.length).toBe(1);
      expect(result.new_sync_seq).toBe(110);
    });
  });
});

import pool from "../src/lib/db";
import { processSyncNewService } from "../src/sync-new/sync.service";
import * as repo from "../src/sync-new/sync.repository";
import { SyncRequestBody } from "../src/sync-new/sync.types";
import { userjwtType } from "../src/types/userjwt";

jest.mock("../src/lib/db", () => ({
  __esModule: true,
  default: {
    connect: jest.fn(),
  },
}));

jest.mock("../src/sync-new/sync.repository");

describe("Sync Service - processSyncNewService", () => {
  let mockClient: {
    query: jest.Mock;
    release: jest.Mock;
  };

  const mockUser: userjwtType = {
    userid: "u-11111111-1111-1111-1111-111111111111",
    role: "asha",
    phc_id: "p-22222222-2222-2222-2222-222222222222",
  };

  const sampleBody: SyncRequestBody = {
    request_id: "req-uuid-1",
    device_id: "device-001",
    last_sync_seq: 50,
    family_units: [
      {
        family_id: "f-1",
        family: {
          id: "f-1",
          operation: "insert",
          version: 1,
          data: { address_line: "Lane 1" },
        },
        members: [
          {
            id: "m-1",
            operation: "insert",
            version: 1,
            data: { name: "Radha" },
          },
        ],
        health_records: [
          {
            id: "hr-1",
            operation: "insert",
            version: 1,
            data: { visit_type: "anc", member_id: "m-1", data_json: {} },
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = {
      query: jest.fn().mockResolvedValue({}),
      release: jest.fn(),
    };
    (pool.connect as jest.Mock).mockResolvedValue(mockClient);

    (repo.fetchAshaData as jest.Mock).mockResolvedValue({
      user_id: mockUser.userid,
      phc_id: mockUser.phc_id,
      area_id: "a-33333333-3333-3333-3333-333333333333",
      role: mockUser.role,
    });

    (repo.pullAllDeltas as jest.Mock).mockResolvedValue({
      changes: { families: [], family_members: [], health_records: [] },
      new_sync_seq: 150,
    });
  });

  it("should return cached response immediately on idempotency hit", async () => {
    const cachedResponse = {
      applied: [{ table: "families" as const, id: "f-1" }],
      conflicts: [],
      changes: { families: [], family_members: [], health_records: [] },
      new_sync_seq: 100,
    };

    (repo.findStoredSyncResponse as jest.Mock).mockResolvedValueOnce(cachedResponse);

    const result = await processSyncNewService(sampleBody, mockUser);

    expect(result).toEqual(cachedResponse);
    expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalled();
    expect(repo.insertFamilySync).not.toHaveBeenCalled();
  });

  it("should process aggregate units, apply changes, and commit transaction", async () => {
    (repo.findStoredSyncResponse as jest.Mock).mockResolvedValueOnce(null);
    (repo.insertFamilySync as jest.Mock).mockResolvedValueOnce("inserted");
    (repo.insertMemberSync as jest.Mock).mockResolvedValueOnce("inserted");
    (repo.insertHealthRecordSync as jest.Mock).mockResolvedValueOnce("inserted");

    const result = await processSyncNewService(sampleBody, mockUser);

    expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
    expect(repo.insertFamilySync).toHaveBeenCalled();
    expect(repo.insertMemberSync).toHaveBeenCalled();
    expect(repo.insertHealthRecordSync).toHaveBeenCalled();
    expect(repo.storeSyncResponse).toHaveBeenCalled();
    expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
    expect(mockClient.release).toHaveBeenCalled();

    expect(result.applied).toEqual([
      { table: "families", id: "f-1" },
      { table: "family_members", id: "m-1" },
      { table: "health_records", id: "hr-1" },
    ]);
    expect(result.conflicts).toEqual([]);
    expect(result.new_sync_seq).toBe(150);
  });

  it("should handle conflicts returned by updates", async () => {
    (repo.findStoredSyncResponse as jest.Mock).mockResolvedValueOnce(null);

    const conflictUpdateBody: SyncRequestBody = {
      request_id: "req-conflict-1",
      device_id: "device-001",
      last_sync_seq: 50,
      family_units: [
        {
          family_id: "f-1",
          family: {
            id: "f-1",
            operation: "update",
            version: 1,
            data: { address_line: "Stale" },
          },
        },
      ],
    };

    const conflictEntry = {
      table: "families" as const,
      id: "f-1",
      server_version: 2,
      server_data: { id: "f-1", version: 2 },
    };

    (repo.updateFamilySync as jest.Mock).mockResolvedValueOnce(conflictEntry);

    const result = await processSyncNewService(conflictUpdateBody, mockUser);

    expect(result.applied).toEqual([]);
    expect(result.conflicts).toEqual([conflictEntry]);
    expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
  });

  it("should rollback transaction and release client on error", async () => {
    (repo.findStoredSyncResponse as jest.Mock).mockResolvedValueOnce(null);
    (repo.insertFamilySync as jest.Mock).mockRejectedValueOnce(
      new Error("Database connection dropped")
    );

    await expect(
      processSyncNewService(sampleBody, mockUser)
    ).rejects.toThrow("Database connection dropped");

    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalled();
  });
});

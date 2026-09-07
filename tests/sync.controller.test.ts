import request from "supertest";
import app from "../src/app";
import * as syncService from "../src/sync-new/sync.service";
import * as jwtUtil from "../src/utils/jwt";

jest.mock("../src/sync-new/sync.service");
jest.mock("../src/utils/jwt");

describe("Sync Controller & Route Integration (POST /api/sync-new)", () => {
  const validFamilyId = "b2c3d4e5-f6a7-4b9c-8d1e-2f3a4b5c6d7e";
  const validRequestId = "a1b2c3d4-e5f6-4a8b-9c0d-1e2f3a4b5c6d";

  const validPayload = {
    request_id: validRequestId,
    device_id: "tab-asha-001",
    last_sync_seq: 10,
    family_units: [
      {
        family_id: validFamilyId,
        family: {
          id: validFamilyId,
          operation: "insert",
          version: 1,
          data: {
            address_line: "Main Basti",
          },
        },
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();

    // Mock verifyAccessToken
    (jwtUtil.verifyAccessToken as jest.Mock).mockReturnValue({
      userid: "u-11111111-1111-1111-1111-111111111111",
      role: "asha",
      phc_id: "p-22222222-2222-2222-2222-222222222222",
    });
  });

  it("should return 401 when Authorization header is missing", async () => {
    const res = await request(app)
      .post("/api/sync-new")
      .send(validPayload);

    expect(res.status).toBe(401);
    expect(res.body.message).toContain("Missing Authorization header");
  });

  it("should return 400 when sync payload is invalid", async () => {
    const res = await request(app)
      .post("/api/sync-new")
      .set("Authorization", "Bearer valid-token")
      .send({
        request_id: "invalid-uuid",
        device_id: "",
        last_sync_seq: 0,
        family_units: [],
      });

    expect(res.status).toBe(400);
  });

  it("should return 200 with sync result when payload and token are valid", async () => {
    const mockSyncResult = {
      applied: [{ table: "families", id: validFamilyId }],
      conflicts: [],
      changes: { families: [], family_members: [], health_records: [] },
      new_sync_seq: 25,
    };

    (syncService.processSyncNewService as jest.Mock).mockResolvedValueOnce(mockSyncResult);

    const res = await request(app)
      .post("/api/sync-new")
      .set("Authorization", "Bearer valid-token")
      .send(validPayload);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(mockSyncResult);
    expect(syncService.processSyncNewService).toHaveBeenCalled();
  });
});

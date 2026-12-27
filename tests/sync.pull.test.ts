process.env.ACCESS_TOKEN_SECRET = "test-access-secret";

import request from "supertest";
import jwt from "jsonwebtoken";
import pool from "../src/lib/db";
import app from "../src/app";
import * as repo from "../src/sync-new/sync.repository";
import { pullSyncService } from "../src/sync-new/sync.service";

const { pullAreaDeltas } = jest.requireActual(
  "../src/sync-new/sync.repository"
) as typeof repo;

jest.mock("../src/lib/db", () => ({
  __esModule: true,
  default: {
    connect: jest.fn(),
    query: jest.fn(),
  },
}));

describe("GET /api/sync/pull", () => {
  let mockClient: {
    query: jest.Mock;
    release: jest.Mock;
  };

  const validToken = jwt.sign(
    { userid: "asha-1", role: "asha", phc_id: "phc-1" },
    "test-access-secret",
    { expiresIn: "30m" }
  );

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = {
      query: jest.fn(),
      release: jest.fn(),
    };
    (pool.connect as jest.Mock).mockResolvedValue(mockClient);
  });

  it("returns 401 when Authorization header is missing", async () => {
    const res = await request(app).get("/api/sync/pull");
    expect(res.status).toBe(401);
  });

  it("returns 400 when query params are invalid", async () => {
    const res = await request(app)
      .get("/api/sync/pull?last_sync_seq=-5")
      .set("Authorization", `Bearer ${validToken}`);

    expect(res.status).toBe(400);
  });

  it("resolves area_id from user_area_map (ignoring client area_id) and returns delta changes", async () => {
    (pool.query as jest.Mock).mockResolvedValueOnce({
      rows: [
        {
          user_id: "asha-1",
          phc_id: "phc-1",
          role: "asha",
          area_id: "authoritative-area-1",
        },
      ],
    });

    mockClient.query
      .mockResolvedValueOnce({ rows: [{ id: "fam-1", sync_seq: 11 }] })
      .mockResolvedValueOnce({ rows: [{ id: "mem-1", sync_seq: 12 }] })
      .mockResolvedValueOnce({ rows: [{ id: "hr-1", sync_seq: 15 }] })
      .mockResolvedValueOnce({ rows: [{ server_sync_seq: "20" }] });

    const res = await request(app)
      .get("/api/sync/pull?area_id=spoofed-area")
      .set("Authorization", `Bearer ${validToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      changes: {
        families: [{ id: "fam-1", sync_seq: 11 }],
        family_members: [{ id: "mem-1", sync_seq: 12 }],
        health_records: [{ id: "hr-1", sync_seq: 15 }],
      },
      new_sync_seq: 15,
      server_sync_seq: 20,
      has_more: false,
    });

    expect(mockClient.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("WHERE area_id = $1 AND sync_seq > $2"),
      ["authoritative-area-1", 0, 201]
    );
    expect(mockClient.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("JOIN families f ON fm.family_id = f.id"),
      ["authoritative-area-1", 0, 201]
    );
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it("returns 403 when user has no active area mapping", async () => {
    (pool.query as jest.Mock).mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .get("/api/sync/pull?last_sync_seq=10&limit=50")
      .set("Authorization", `Bearer ${validToken}`);

    expect(res.status).toBe(403);
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe("pullAreaDeltas pagination & edge cases", () => {
  let mockClient: {
    query: jest.Mock;
    release: jest.Mock;
  };

  beforeEach(() => {
    mockClient = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };
  });

  it("returns lastSyncSeq and has_more=false when no new rows exist", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ server_sync_seq: 42 }] });

    const result = await pullAreaDeltas(
      "area-1",
      42,
      200,
      mockClient as unknown as any
    );

    expect(result).toEqual({
      changes: {
        families: [],
        family_members: [],
        health_records: [],
      },
      new_sync_seq: 42,
      server_sync_seq: 42,
      has_more: false,
    });
  });

  it("paginates globally by sync_seq ASC without skipping rows across tables", async () => {
    mockClient.query
      .mockResolvedValueOnce({
        rows: [
          { id: "f-1", sync_seq: 5 },
          { id: "f-2", sync_seq: 8 },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "m-1", sync_seq: 6 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "hr-1", sync_seq: 10 }],
      })
      .mockResolvedValueOnce({ rows: [{ server_sync_seq: 10 }] });

    const result = await pullAreaDeltas(
      "area-1",
      0,
      2,
      mockClient as unknown as any
    );

    expect(result).toEqual({
      changes: {
        families: [{ id: "f-1", sync_seq: 5 }],
        family_members: [{ id: "m-1", sync_seq: 6 }],
        health_records: [],
      },
      new_sync_seq: 6,
      server_sync_seq: 10,
      has_more: true,
    });
  });

  it("releases client if pullAreaDeltas throws inside pullSyncService", async () => {
    (pool.query as jest.Mock).mockResolvedValueOnce({
      rows: [
        {
          user_id: "asha-1",
          phc_id: "phc-1",
          role: "asha",
          area_id: "area-1",
        },
      ],
    });
    (pool.connect as jest.Mock).mockResolvedValue(mockClient);
    mockClient.query.mockRejectedValueOnce(new Error("DB error"));

    await expect(
      pullSyncService(
        { last_sync_seq: 0, limit: 200 },
        { userid: "asha-1", role: "asha", phc_id: "phc-1" }
      )
    ).rejects.toThrow("DB error");

    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });
});

import { Request, Response, NextFunction } from "express";
import { validateSyncNewRequest } from "../src/sync-new/sync.middleware";
import AppError from "../src/utils/Apperror";

describe("Sync Middleware - validateSyncNewRequest", () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let nextFn: jest.Mock;

  beforeEach(() => {
    mockReq = {};
    mockRes = {};
    nextFn = jest.fn();
  });

  it("should call next() with no errors for a valid sync payload", () => {
    mockReq.body = {
      request_id: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
      device_id: "device-123",
      last_sync_seq: 10,
      family_units: [],
    };

    validateSyncNewRequest(
      mockReq as Request,
      mockRes as Response,
      nextFn as NextFunction
    );

    expect(nextFn).toHaveBeenCalledWith();
    expect(mockReq.body.request_id).toBe("a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d");
  });

  it("should call next(AppError) with 400 when request_id is invalid", () => {
    mockReq.body = {
      request_id: "invalid-uuid",
      device_id: "device-123",
      last_sync_seq: 10,
      family_units: [],
    };

    validateSyncNewRequest(
      mockReq as Request,
      mockRes as Response,
      nextFn as NextFunction
    );

    expect(nextFn).toHaveBeenCalled();
    const errorArg = nextFn.mock.calls[0][0];
    expect(errorArg).toBeInstanceOf(AppError);
    expect(errorArg.statusCode).toBe(400);
    expect(errorArg.message).toContain("request_id");
  });

  it("should call next(AppError) with 400 when missing device_id", () => {
    mockReq.body = {
      request_id: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
      device_id: "",
      last_sync_seq: 10,
      family_units: [],
    };

    validateSyncNewRequest(
      mockReq as Request,
      mockRes as Response,
      nextFn as NextFunction
    );

    expect(nextFn).toHaveBeenCalled();
    const errorArg = nextFn.mock.calls[0][0];
    expect(errorArg).toBeInstanceOf(AppError);
    expect(errorArg.statusCode).toBe(400);
  });
});

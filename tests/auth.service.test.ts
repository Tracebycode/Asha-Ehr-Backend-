process.env.ACCESS_TOKEN_SECRET = "test-access-secret";
process.env.REFRESH_TOKEN_SECRET = "test-refresh-secret";

import jwt from "jsonwebtoken";
import pool from "../src/lib/db";
import AuthRepository from "../src/modules/auth/auth.repository";
import { comparePassword } from "../src/lib/password";
import { loginservice, refreshService } from "../src/modules/auth/auth.services";
import { hashToken } from "../src/modules/auth/auth.utils";

jest.mock("../src/lib/db", () => ({
  __esModule: true,
  default: {
    connect: jest.fn(),
  },
}));

jest.mock("../src/lib/password", () => ({
  comparePassword: jest.fn(),
}));

jest.mock("../src/modules/auth/auth.repository");

describe("Auth Service", () => {
  let mockClient: {
    query: jest.Mock;
    release: jest.Mock;
  };

  const sampleUser = {
    id: "user-uuid-1",
    name: "Asha Worker",
    phone: "9876543210",
    gender: "F",
    dob: "1990-01-01",
    education_level: "12th",
    role: "asha",
    authority_level: 1,
    phc_id: "phc-uuid-1",
    password_hash: "$2b$10$hashedpassword",
    created_by: "admin-1",
    approved_by: "admin-1",
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };
    (pool.connect as jest.Mock).mockResolvedValue(mockClient);
  });

  describe("loginservice", () => {
    it("throws 404 when active user is not found", async () => {
      (AuthRepository.findUser as jest.Mock).mockResolvedValue({ rows: [] });

      await expect(
        loginservice({
          phone: "9876543210",
          password: "password123",
          device_id: "device-1",
        })
      ).rejects.toMatchObject({ message: "User not found", statusCode: 404 });

      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it("throws 401 when password is invalid", async () => {
      (AuthRepository.findUser as jest.Mock).mockResolvedValue({
        rows: [sampleUser],
      });
      (comparePassword as jest.Mock).mockResolvedValue(false);

      await expect(
        loginservice({
          phone: "9876543210",
          password: "wrongpassword",
          device_id: "device-1",
        })
      ).rejects.toMatchObject({ message: "Invalid password", statusCode: 401 });

      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it("revokes existing active session, inserts new session in transaction, and returns tokens + user details", async () => {
      (AuthRepository.findUser as jest.Mock).mockResolvedValue({
        rows: [sampleUser],
      });
      (comparePassword as jest.Mock).mockResolvedValue(true);
      (AuthRepository.findActiveSession as jest.Mock).mockResolvedValue({
        rows: [{ id: "old-session-id" }],
      });
      (AuthRepository.revokeActiveSessions as jest.Mock).mockResolvedValue({
        rows: [],
      });
      (AuthRepository.createSession as jest.Mock).mockResolvedValue({
        rows: [{ id: "new-session-id" }],
      });

      const result = await loginservice({
        phone: "9876543210",
        password: "password123",
        device_id: "device-1",
      });

      expect(mockClient.query).toHaveBeenNthCalledWith(1, "BEGIN");
      expect(AuthRepository.findActiveSession).toHaveBeenCalledWith(
        "user-uuid-1",
        "device-1",
        mockClient
      );
      expect(AuthRepository.revokeActiveSessions).toHaveBeenCalledWith(
        "user-uuid-1",
        "device-1",
        mockClient
      );
      expect(AuthRepository.createSession).toHaveBeenCalledWith(
        "user-uuid-1",
        "device-1",
        hashToken(result.refresh_token),
        expect.any(Date),
        mockClient
      );
      expect(mockClient.query).toHaveBeenNthCalledWith(2, "COMMIT");
      expect(mockClient.release).toHaveBeenCalledTimes(1);

      const accessDecoded = jwt.verify(
        result.access_token,
        "test-access-secret"
      ) as jwt.JwtPayload;
      expect(accessDecoded.userid).toBe("user-uuid-1");
      expect(accessDecoded.exp! - accessDecoded.iat!).toBe(30 * 60);

      const refreshDecoded = jwt.verify(
        result.refresh_token,
        "test-refresh-secret"
      ) as jwt.JwtPayload;
      expect(refreshDecoded.exp! - refreshDecoded.iat!).toBe(30 * 24 * 60 * 60);

      expect(result.user).toEqual({
        id: "user-uuid-1",
        name: "Asha Worker",
        phone: "9876543210",
        gender: "F",
        dob: "1990-01-01",
        education_level: "12th",
        role: "asha",
        authority_level: 1,
        phc_id: "phc-uuid-1",
      });
      expect((result.user as unknown as Record<string, unknown>).password_hash).toBeUndefined();
    });

    it("does not call revokeActiveSessions when no active session exists", async () => {
      (AuthRepository.findUser as jest.Mock).mockResolvedValue({
        rows: [sampleUser],
      });
      (comparePassword as jest.Mock).mockResolvedValue(true);
      (AuthRepository.findActiveSession as jest.Mock).mockResolvedValue({
        rows: [],
      });
      (AuthRepository.createSession as jest.Mock).mockResolvedValue({
        rows: [{ id: "new-session-id" }],
      });

      await loginservice({
        phone: "9876543210",
        password: "password123",
        device_id: "device-2",
      });

      expect(AuthRepository.revokeActiveSessions).not.toHaveBeenCalled();
      expect(AuthRepository.createSession).toHaveBeenCalledTimes(1);
    });
  });

  describe("refreshService", () => {
    it("throws 401 for an invalid refresh token JWT", async () => {
      await expect(
        refreshService({
          refresh_token: "invalid.jwt.token",
          device_id: "device-1",
        })
      ).rejects.toMatchObject({
        message: "Invalid or expired refresh token",
        statusCode: 401,
      });

      expect(pool.connect).not.toHaveBeenCalled();
    });

    it("throws 401 and rolls back when no valid session matches hash + device_id", async () => {
      const validJwt = jwt.sign(
        { userid: "user-uuid-1", role: "asha", phc_id: "phc-uuid-1" },
        "test-refresh-secret",
        { expiresIn: "30d" }
      );
      (AuthRepository.findValidRefreshSession as jest.Mock).mockResolvedValue({
        rows: [],
      });

      await expect(
        refreshService({
          refresh_token: validJwt,
          device_id: "device-1",
        })
      ).rejects.toMatchObject({
        message: "Invalid or expired refresh token",
        statusCode: 401,
      });

      expect(mockClient.query).toHaveBeenCalledWith("BEGIN");
      expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it("rotates refresh_token_hash and expires_at and returns new tokens", async () => {
      const oldRefreshToken = jwt.sign(
        { userid: "user-uuid-1", role: "asha", phc_id: "phc-uuid-1" },
        "test-refresh-secret",
        { expiresIn: "30d" }
      );

      (AuthRepository.findValidRefreshSession as jest.Mock).mockResolvedValue({
        rows: [
          {
            session_id: "session-1",
            user_id: "user-uuid-1",
            role: "asha",
            phc_id: "phc-uuid-1",
          },
        ],
      });
      (AuthRepository.rotateSession as jest.Mock).mockResolvedValue({
        rows: [{ id: "session-1" }],
      });

      const result = await refreshService({
        refresh_token: oldRefreshToken,
        device_id: "device-1",
      });

      expect(AuthRepository.findValidRefreshSession).toHaveBeenCalledWith(
        hashToken(oldRefreshToken),
        "device-1",
        mockClient
      );
      expect(result.refresh_token).not.toBe(oldRefreshToken);
      expect(AuthRepository.rotateSession).toHaveBeenCalledWith(
        "session-1",
        hashToken(result.refresh_token),
        expect.any(Date),
        mockClient
      );
      expect(mockClient.query).toHaveBeenNthCalledWith(1, "BEGIN");
      expect(mockClient.query).toHaveBeenNthCalledWith(2, "COMMIT");
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });
  });
});

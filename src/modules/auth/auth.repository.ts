import { PoolClient } from "pg";
import { LoginType } from "./auth.types";

export const findUser = async (user: Pick<LoginType, "phone">, client: PoolClient) => {
    const query = `
        SELECT * FROM users
        WHERE phone = $1
        AND is_active = $2
    `;

    const result = await client.query(query, [user.phone, true]);
    return result;
};

export const findActiveSession = async (
    userId: string,
    deviceId: string,
    client: PoolClient
) => {
    const query = `
        SELECT id FROM user_sessions
        WHERE user_id = $1
          AND device_id = $2
          AND is_revoked = false
    `;

    return client.query(query, [userId, deviceId]);
};

export const revokeActiveSessions = async (
    userId: string,
    deviceId: string,
    client: PoolClient
) => {
    const query = `
        UPDATE user_sessions
        SET is_revoked = true
        WHERE user_id = $1
          AND device_id = $2
          AND is_revoked = false
    `;

    return client.query(query, [userId, deviceId]);
};

export const createSession = async (
    userId: string,
    deviceId: string,
    refreshTokenHash: string,
    expiresAt: Date,
    client: PoolClient
) => {
    const query = `
        INSERT INTO user_sessions (user_id, device_id, refresh_token_hash, expires_at, is_revoked)
        VALUES ($1, $2, $3, $4, false)
        RETURNING *
    `;

    return client.query(query, [userId, deviceId, refreshTokenHash, expiresAt]);
};

export const findValidRefreshSession = async (
    refreshTokenHash: string,
    deviceId: string,
    client: PoolClient
) => {
    const query = `
        SELECT us.id AS session_id, us.user_id, u.role, u.phc_id
        FROM user_sessions us
        JOIN users u ON u.id = us.user_id
        WHERE us.refresh_token_hash = $1
          AND us.device_id = $2
          AND us.is_revoked = false
          AND us.expires_at > NOW()
          AND u.is_active = true
    `;

    return client.query(query, [refreshTokenHash, deviceId]);
};

export const rotateSession = async (
    sessionId: string,
    newRefreshTokenHash: string,
    newExpiresAt: Date,
    client: PoolClient
) => {
    const query = `
        UPDATE user_sessions
        SET refresh_token_hash = $1,
            expires_at = $2,
            last_used_at = NOW()
        WHERE id = $3
        RETURNING *
    `;

    return client.query(query, [newRefreshTokenHash, newExpiresAt, sessionId]);
};

export default {
    findUser,
    findActiveSession,
    revokeActiveSessions,
    createSession,
    findValidRefreshSession,
    rotateSession,
};

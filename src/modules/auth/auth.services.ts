import AuthRepository from "./auth.repository";
import { comparePassword } from "../../lib/password";
import {
    generateAccessToken,
    generateRefreshToken,
    verifyRefreshToken,
} from "../../utils/jwt";
import AppError from "../../utils/Apperror";
import { LoginType, RefreshType, Userdb, UserDetails } from "./auth.types";
import { hashToken } from "./auth.utils";
import pool from "../../lib/db";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export const loginservice = async (LoginCredentials: LoginType) => {
    const client = await pool.connect();
    try {
        const result = await AuthRepository.findUser(LoginCredentials, client);
        if (result.rows.length === 0) {
            throw new AppError("User not found", 404);
        }

        const user: Userdb = result.rows[0];
        const isPasswordValid = await comparePassword(
            LoginCredentials.password,
            user.password_hash
        );
        if (!isPasswordValid) {
            throw new AppError("Invalid password", 401);
        }

        const payload = {
            userid: user.id,
            role: user.role,
            phc_id: user.phc_id,
        };

        const access_token = generateAccessToken(payload);
        const refresh_token = generateRefreshToken(payload);
        const refreshTokenHash = hashToken(refresh_token);
        const expiresAt = new Date(Date.now() + THIRTY_DAYS_MS);

        await client.query("BEGIN");

        const activeSession = await AuthRepository.findActiveSession(
            user.id,
            LoginCredentials.device_id,
            client
        );
        if (activeSession.rows.length > 0) {
            await AuthRepository.revokeActiveSessions(
                user.id,
                LoginCredentials.device_id,
                client
            );
        }

        await AuthRepository.createSession(
            user.id,
            LoginCredentials.device_id,
            refreshTokenHash,
            expiresAt,
            client
        );

        await client.query("COMMIT");

        const userDetails: UserDetails = {
            id: user.id,
            name: user.name,
            phone: user.phone,
            gender: user.gender,
            dob: user.dob,
            education_level: user.education_level,
            role: user.role,
            authority_level: user.authority_level,
            phc_id: user.phc_id,
        };

        return {
            access_token,
            refresh_token,
            user: userDetails,
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};

export const refreshService = async ({ refresh_token, device_id }: RefreshType) => {
    try {
        verifyRefreshToken(refresh_token);
    } catch {
        throw new AppError("Invalid or expired refresh token", 401);
    }

    const tokenHash = hashToken(refresh_token);
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const sessionResult = await AuthRepository.findValidRefreshSession(
            tokenHash,
            device_id,
            client
        );
        if (sessionResult.rows.length === 0) {
            throw new AppError("Invalid or expired refresh token", 401);
        }

        const session = sessionResult.rows[0];
        const payload = {
            userid: session.user_id,
            role: session.role,
            phc_id: session.phc_id,
        };

        const access_token = generateAccessToken(payload);
        const newRefreshToken = generateRefreshToken(payload);
        const newRefreshTokenHash = hashToken(newRefreshToken);
        const newExpiresAt = new Date(Date.now() + THIRTY_DAYS_MS);

        await AuthRepository.rotateSession(
            session.session_id,
            newRefreshTokenHash,
            newExpiresAt,
            client
        );

        await client.query("COMMIT");

        return {
            access_token,
            refresh_token: newRefreshToken,
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};

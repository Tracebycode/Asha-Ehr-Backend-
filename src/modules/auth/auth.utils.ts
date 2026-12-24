import crypto from "crypto";

/**
 * Hashes a token using SHA-256 and returns the hex digest.
 */
export const hashToken = (token: string): string => {
    return crypto.createHash("sha256").update(token).digest("hex");
};

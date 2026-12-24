import zod from "zod";

export const loginSchema = zod.object({
    phone: zod.string().min(10).max(10),
    password: zod.string().min(6),
    device_id: zod.string().min(1),
});

export const refreshSchema = zod.object({
    refresh_token: zod.string().min(1),
    device_id: zod.string().min(1),
});

export const registerSchema = zod.object({
    phone: zod.string().min(10).max(10),
    password: zod.string().min(6),
    role: zod.string().optional(),
    phc_id: zod.string().optional()
});
import { NextFunction, Request, Response } from "express";
import { loginSchema, refreshSchema } from "./auth.schema";
import AppError from "../../utils/Apperror";

export const validateLogin = (req: Request, res: Response, next: NextFunction) => {
    try {
        req.body = loginSchema.parse(req.body);
        next();
    } catch {
        throw new AppError("Invalid request body", 400);
    }
};

export const validateRefresh = (req: Request, res: Response, next: NextFunction) => {
    try {
        req.body = refreshSchema.parse(req.body);
        next();
    } catch {
        throw new AppError("Invalid request body", 400);
    }
};
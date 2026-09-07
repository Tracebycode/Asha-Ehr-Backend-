import { NextFunction, Request, Response } from "express";
import AppError from "../utils/Apperror";
import { SyncRequestSchema } from "./sync.schema";
import { ZodError } from "zod";

/**
 * Validate and coerce the incoming aggregate sync request body against SyncRequestSchema.
 * On failure, throws a 400 AppError with clear field validation context.
 */
export const validateSyncNewRequest = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  try {
    const parsed = SyncRequestSchema.parse(req.body);
    req.body = parsed;
    next();
  } catch (error: any) {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      const fieldPath = issue?.path.join(".") || "body";
      const message = `${issue?.message || "Invalid payload"} at '${fieldPath}'`;
      return next(new AppError(message, 400));
    }
    return next(new AppError("Invalid sync request body", 400));
  }
};

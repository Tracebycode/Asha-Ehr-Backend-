import { NextFunction, Request, Response } from "express";
import AppError from "../utils/Apperror";
import { SyncPullQuerySchema, SyncRequestSchema } from "./sync.schema";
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

/**
 * Validate and coerce GET /api/sync/pull query parameters (last_sync_seq, limit).
 * Stores the validated query in res.locals.pullQuery to avoid mutating Express 5's req.query getter.
 */
export const validateSyncPullRequest = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  try {
    const parsed = SyncPullQuerySchema.parse(req.query);
    res.locals.pullQuery = parsed;
    next();
  } catch (error: any) {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      const fieldPath = issue?.path.join(".") || "query";
      const message = `${issue?.message || "Invalid query"} at '${fieldPath}'`;
      return next(new AppError(message, 400));
    }
    return next(new AppError("Invalid sync pull query parameters", 400));
  }
};

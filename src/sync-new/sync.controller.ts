import { NextFunction, Request, Response } from "express";
import { userjwtType } from "../types/userjwt";
import { processSyncNewService, pullSyncService } from "./sync.service";
import { SyncPullQuery, SyncRequestBody } from "./sync.types";

export const syncNewController = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const user = req.user as userjwtType;
    const body = req.body as SyncRequestBody;

    const result = await processSyncNewService(body, user);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

export const syncPullController = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const user = req.user as userjwtType;
    const query = (res.locals.pullQuery ?? {
      last_sync_seq: Number(req.query.last_sync_seq ?? 0),
      limit: Number(req.query.limit ?? 200),
    }) as SyncPullQuery;

    const result = await pullSyncService(query, user);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

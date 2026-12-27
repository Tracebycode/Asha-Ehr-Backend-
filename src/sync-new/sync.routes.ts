import express from "express";
import { authenticateheader } from "../middleware/auth";
import {
  validateSyncNewRequest,
  validateSyncPullRequest,
} from "./sync.middleware";
import { syncNewController, syncPullController } from "./sync.controller";

const router = express.Router();

// POST /api/sync-new
// Authenticated via JWT; parses and syncs aggregate FamilySyncUnits
router.post("/", authenticateheader, validateSyncNewRequest, syncNewController);

// GET /api/sync-new/pull (also mounted at GET /api/sync/pull)
router.get("/pull", authenticateheader, validateSyncPullRequest, syncPullController);

export default router;

import express from "express";
import { authenticateheader } from "../middleware/auth";
import { validateSyncNewRequest } from "./sync.middleware";
import { syncNewController } from "./sync.controller";

const router = express.Router();

// POST /api/sync-new
// Authenticated via JWT; parses and syncs aggregate FamilySyncUnits
router.post("/", authenticateheader, validateSyncNewRequest, syncNewController);

export default router;

import { SyncRequestBody } from "../sync.types";
import fullFamilyInsertJson from "./full_family_insert.json";
import familyUnitUpdateJson from "./family_unit_update.json";
import softDeleteMemberJson from "./soft_delete_member.json";
import pullOnlySyncJson from "./pull_only_sync.json";

/**
 * Pre-configured, fully validated example payloads for the /api/sync-new endpoint.
 */
export const exampleFullFamilyInsertPayload: SyncRequestBody = fullFamilyInsertJson as SyncRequestBody;
export const exampleFamilyUnitUpdatePayload: SyncRequestBody = familyUnitUpdateJson as SyncRequestBody;
export const exampleSoftDeleteMemberPayload: SyncRequestBody = softDeleteMemberJson as SyncRequestBody;
export const examplePullOnlySyncPayload: SyncRequestBody = pullOnlySyncJson as SyncRequestBody;

export const allExamplePayloads = {
  fullFamilyInsert: exampleFullFamilyInsertPayload,
  familyUnitUpdate: exampleFamilyUnitUpdatePayload,
  softDeleteMember: exampleSoftDeleteMemberPayload,
  pullOnlySync: examplePullOnlySyncPayload,
};

export default allExamplePayloads;

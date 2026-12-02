import type { WorksheetHoldStatus } from "#shared/types/bulkWorksheetHold";
import { requireOwnedBulkJob } from "~~/server/utils/bulkPosterSheetPending";
import { holdStatus } from "~~/server/utils/bulkWorksheetHold";

/** The batch's poster data review hold, if any, for the Review Posters step. */
export default defineEventHandler(
  async (event): Promise<WorksheetHoldStatus> => {
    const job = await requireOwnedBulkJob(event);
    setResponseHeader(event, "Cache-Control", "no-store");

    return holdStatus(job.id, ["data_review"]);
  },
);

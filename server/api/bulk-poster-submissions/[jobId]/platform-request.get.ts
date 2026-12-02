import type { WorksheetHoldStatus } from "#shared/types/bulkWorksheetHold";
import { requirePosterSheetJob } from "~~/server/utils/bulkPosterSheetPending";
import { holdStatus } from "~~/server/utils/bulkWorksheetHold";

/** The batch's worksheet hold, if any (a poster data review isn't one). */
export default defineEventHandler(
  async (event): Promise<WorksheetHoldStatus> => {
    const job = await requirePosterSheetJob(event);
    setResponseHeader(event, "Cache-Control", "no-store");

    return holdStatus(job.id, ["unsupported_platform", "worksheet_error"]);
  },
);

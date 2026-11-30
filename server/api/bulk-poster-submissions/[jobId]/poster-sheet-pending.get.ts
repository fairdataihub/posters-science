import type { PendingPosterSheet } from "#shared/types/posterSheetMapping";
import { relinkPendingPosterSheet } from "#shared/utils/posterSheetRelink";
import {
  requirePosterSheetJob,
  updateStoredPosterSheet,
} from "~~/server/utils/bulkPosterSheetPending";

/**
 * The confirmed poster sheet waiting on this batch, or null. Rows mapped
 * against file names still uploading at the time are re-linked here to the
 * stored file names, and the re-linked sheet is saved back.
 */
export default defineEventHandler(
  async (event): Promise<{ pending: PendingPosterSheet | null }> => {
    const job = await requirePosterSheetJob(event);
    setResponseHeader(event, "Cache-Control", "no-store");

    const fileNames = (job.stagedPosters ?? []).map(
      (poster) => poster.fileName,
    );
    const pending = await updateStoredPosterSheet(job.id, (stored) =>
      stored ? relinkPendingPosterSheet(stored, fileNames) : null,
    );

    return { pending };
  },
);

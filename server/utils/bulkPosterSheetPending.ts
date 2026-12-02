import type { PendingPosterSheet } from "#shared/types/posterSheetMapping";
import { isPendingPosterSheet } from "#shared/utils/posterSheetRelink";
import { getBulkPosterSubmissionJobRepository } from "~~/server/utils/bulkPosterSubmissionJobs";
import { requireFeature } from "~~/server/utils/features";
import prisma from "~~/server/utils/prisma";
import type { H3Event } from "h3";

/** A pending sheet for a few thousand posters with abstracts stays well under this. */
export const MAX_PENDING_SHEET_BYTES = 25 * 1024 * 1024;

/** Owner check shared by the pending sheet routes. */
export async function requirePosterSheetJob(event: H3Event) {
  requireFeature("poster_sheet_mapping", event);

  return requireOwnedBulkJob(event);
}

/** The signed-in user's batch from the route's jobId, or 404. */
export async function requireOwnedBulkJob(event: H3Event) {
  const session = await requireDbUserSession(event);
  const jobId = getRouterParam(event, "jobId");
  if (!jobId) {
    throw createError({ statusCode: 400, statusMessage: "Job id is required" });
  }
  const job = await getBulkPosterSubmissionJobRepository().getByIdForUser(
    jobId,
    session.user.id,
  );
  if (!job) {
    throw createError({
      statusCode: 404,
      statusMessage: "Bulk import not found",
    });
  }

  return job;
}

/**
 * Change the stored sheet with the batch row locked. `change` gets the stored
 * sheet (or null) and returns the sheet to save, or the same object or null
 * to leave it as is. savedPosterIds from the stored sheet are always kept, so
 * a write from the browser can't unlock posters saved in the grid.
 */
export async function updateStoredPosterSheet(
  jobId: string,
  change: (stored: PendingPosterSheet | null) => PendingPosterSheet | null,
): Promise<PendingPosterSheet | null> {
  return await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "BulkSubmission" WHERE id = ${jobId} FOR UPDATE`;
    const record = await tx.bulkSubmission.findUnique({
      where: { id: jobId },
      select: { posterSheet: true },
    });
    const stored = isPendingPosterSheet(record?.posterSheet)
      ? record.posterSheet
      : null;
    const next = change(stored);
    if (!next || next === stored) return stored;

    const saved = new Set([
      ...(stored?.savedPosterIds ?? []),
      ...(next.savedPosterIds ?? []),
    ]);
    const toSave = saved.size ? { ...next, savedPosterIds: [...saved] } : next;
    await tx.bulkSubmission.update({
      where: { id: jobId },
      data: { posterSheet: toSave as never },
    });

    return toSave;
  });
}

import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import {
  removeBulkImportPosterByFilePath,
  removePostersFromBulkImportJob,
} from "~~/server/utils/bulkImportRemovePoster";
import { getBulkPosterSubmissionJobRepository } from "~~/server/utils/bulkPosterSubmissionJobs";
import prisma from "~~/server/utils/prisma";

/**
 * Remove one poster from a batch: a staged file by filePath, or a draft
 * poster this batch created by posterId (the review grid's Remove poster).
 */
export default defineEventHandler(async (event) => {
  const session = await requireDbUserSession(event);
  const jobId = getRouterParam(event, "jobId");

  if (!jobId) {
    throw createError({
      statusCode: 400,
      statusMessage: "Job id is required",
    });
  }

  const body = await readBody<{ filePath?: string; posterId?: number }>(event);
  const posterId = Number(body?.posterId);

  if (body?.posterId != null) {
    if (!Number.isInteger(posterId)) {
      throw createError({
        statusCode: 400,
        statusMessage: "posterId must be a number",
      });
    }
    const job = await getBulkPosterSubmissionJobRepository().getByIdForUser(
      jobId,
      session.user.id,
    );
    const created =
      (job?.submissionSummary as BulkImportSubmissionSummary | null)
        ?.createdPosters ?? [];
    if (!job) {
      throw createError({
        statusCode: 404,
        statusMessage: "Bulk import not found",
      });
    }
    // Only a draft this batch created; never another of the user's drafts.
    if (!created.some((entry) => entry.posterId === posterId)) {
      // Already gone (a retry after a lost response): removal is done.
      const owned = await prisma.poster.findFirst({
        where: { id: posterId, userId: session.user.id },
        select: { id: true },
      });
      if (!owned) return { job, alreadyRemoved: true };
      throw createError({
        statusCode: 404,
        statusMessage: "Poster not found in this import",
      });
    }
    const result = await removePostersFromBulkImportJob(
      session.user.id,
      jobId,
      [{ posterId }],
    );

    return { job: result.job };
  }

  const filePath = body?.filePath?.trim();

  if (!filePath) {
    throw createError({
      statusCode: 400,
      statusMessage: "filePath or posterId is required",
    });
  }

  const result = await removeBulkImportPosterByFilePath(
    session.user.id,
    jobId,
    filePath,
  );

  return { job: result.job };
});

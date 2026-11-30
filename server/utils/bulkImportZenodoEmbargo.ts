import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import { normalizeBulkImportReviewEmbargoDays } from "#shared/types/bulkImportReviewEmbargo";
import { posterIdsFromBulkSubmissionSummary } from "~~/server/utils/bulkImportDashboard";
import { findBulkSubmissionJobForPoster } from "~~/server/utils/bulkSubmissionForPoster";
import prisma from "~~/server/utils/prisma";

/** Embargo days for a poster from its bulk batch, or null if there's none. */
export type BulkEmbargoDaysLookup = (posterId: number) => number | null;

function embargoDaysFromSummary(summary: unknown): number | null {
  const parsed = (summary ?? {}) as BulkImportSubmissionSummary;
  if (!parsed.reviewEmbargoEnabled) return null;

  return normalizeBulkImportReviewEmbargoDays(parsed.reviewEmbargoDays);
}

/**
 * Batch version of bulkZenodoFileEmbargoDaysForPoster: one query for all of
 * the user's batches. Most recently updated batch wins, same as before.
 */
export async function loadBulkZenodoFileEmbargoDays(
  userId: string,
): Promise<BulkEmbargoDaysLookup> {
  const jobs = await prisma.bulkSubmission.findMany({
    where: {
      userId,
      status: { in: ["draft", "processing", "completed", "failed"] },
    },
    select: { submissionSummary: true },
    orderBy: { updated: "desc" },
  });

  const daysByPosterId = new Map<number, number | null>();
  for (const job of jobs) {
    const days = embargoDaysFromSummary(job.submissionSummary);
    for (const posterId of posterIdsFromBulkSubmissionSummary(
      job.submissionSummary,
    )) {
      if (!daysByPosterId.has(posterId)) daysByPosterId.set(posterId, days);
    }
  }

  return (posterId) => daysByPosterId.get(posterId) ?? null;
}

/**
 * When a poster belongs to a bulk import batch with review embargo enabled,
 * returns the configured embargo length in days for Zenodo file access.
 */
export async function bulkZenodoFileEmbargoDaysForPoster(
  userId: string,
  posterId: number,
): Promise<number | null> {
  const bulkJob = await findBulkSubmissionJobForPoster(userId, posterId);
  if (!bulkJob) return null;

  const job = await prisma.bulkSubmission.findFirst({
    where: { id: bulkJob.id, userId },
    select: { submissionSummary: true },
  });

  return embargoDaysFromSummary(job?.submissionSummary);
}

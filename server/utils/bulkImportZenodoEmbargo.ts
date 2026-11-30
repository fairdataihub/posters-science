import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import { normalizeBulkImportReviewEmbargoDays } from "#shared/types/bulkImportReviewEmbargo";
import { posterIdsFromBulkSubmissionSummary } from "~~/server/utils/bulkImportDashboard";
import prisma from "~~/server/utils/prisma";

/** Embargo days for a poster from its bulk batch, or null if there's none. */
export type BulkEmbargoDaysLookup = (posterId: number) => number | null;

function embargoDaysFromSummary(summary: unknown): number | null {
  const parsed = (summary ?? {}) as BulkImportSubmissionSummary;
  if (!parsed.reviewEmbargoEnabled) return null;

  return normalizeBulkImportReviewEmbargoDays(parsed.reviewEmbargoDays);
}

/**
 * Embargo days for each of the user's posters, from their bulk batches, in
 * one query. If several batches list a poster, the most recently updated wins.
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

/** Embargo days for one poster from its bulk batch, or null if there's none. */
export async function bulkZenodoFileEmbargoDaysForPoster(
  userId: string,
  posterId: number,
): Promise<number | null> {
  const embargoDays = await loadBulkZenodoFileEmbargoDays(userId);

  return embargoDays(posterId);
}

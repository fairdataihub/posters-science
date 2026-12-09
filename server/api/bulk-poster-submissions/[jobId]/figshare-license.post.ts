// Switches a bulk upload to one of the licenses the user's Figshare account
// offers, from the Figshare publish section, so the organizer doesn't have to
// go back to the License step. The batch license and every poster's metadata
// change right away, so downloads and poster.json show the new license too.
import * as z from "zod";
import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import { posterIdsFromBulkSubmissionSummary } from "~~/server/utils/bulkImportDashboard";
import { applyBulkSubmissionMetadataToPosters } from "~~/server/utils/bulkImportPosterMetadata";
import { getBulkPosterSubmissionJobRepository } from "~~/server/utils/bulkPosterSubmissionJobs";
import { assertPosterDataUnlocked } from "~~/server/utils/bulkWorksheetHold";

const bodySchema = z.object({
  licenseId: z.number().int().positive(),
});

export default defineEventHandler(async (event) => {
  const session = await requireDbUserSession(event);
  const userId = session.user.id;
  const jobId = getRouterParam(event, "jobId");

  if (!jobId) {
    throw createError({
      statusCode: 400,
      statusMessage: "Job id is required",
    });
  }

  const { licenseId } = await readValidatedBody(event, bodySchema.parse);
  const repository = getBulkPosterSubmissionJobRepository();
  const job = await repository.getByIdForUser(jobId, userId);

  if (!job) {
    throw createError({
      statusCode: 404,
      statusMessage: "Bulk import not found",
    });
  }

  await assertPosterDataUnlocked(jobId);

  const posters = await prisma.poster.findMany({
    where: {
      id: { in: posterIdsFromBulkSubmissionSummary(job.submissionSummary) },
      userId,
    },
    select: {
      status: true,
      figshareDeposition: { select: { status: true } },
    },
  });

  if (bulkLicenseLocked(posters)) {
    throw createError({
      statusCode: 409,
      statusMessage:
        "A poster in this batch is already published, so its license can't change.",
    });
  }

  const status = await getFigshareConnectionStatus(userId);

  if (!status.connected || !status.token || !status.rawAccount) {
    throw createError({
      statusCode: 400,
      statusMessage: "Connect your Figshare account first.",
    });
  }

  let licenses: Awaited<ReturnType<typeof figshareAccountOptions>>["licenses"];

  try {
    ({ licenses } = await figshareAccountOptions(
      status.token,
      status.rawAccount.institution_id ?? 0,
    ));
  } catch {
    throw createError({
      statusCode: 502,
      statusMessage: FIGSHARE_OPTIONS_ERROR,
    });
  }

  const license = licenses.find((entry) => entry.value === licenseId);

  if (!license) {
    throw createError({
      statusCode: 400,
      statusMessage: "Choose one of the licenses your Figshare account offers.",
    });
  }

  const spdxId = bulkSpdxForFigshareLicense(license);

  if (!spdxId) {
    throw createError({
      statusCode: 400,
      statusMessage: `${license.name} can't be used for a batch. Choose another license.`,
    });
  }

  const summary = (job.submissionSummary ?? {}) as BulkImportSubmissionSummary;

  if (summary.uniformLicense !== spdxId) {
    await repository.updateForUser(jobId, userId, {
      submissionSummary: { ...summary, uniformLicense: spdxId },
    });
  }

  // Posters already on this license are skipped.
  await applyBulkSubmissionMetadataToPosters(userId, jobId);

  return { license: spdxId };
});

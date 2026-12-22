// What the bulk upload's Figshare publish form needs: how the user can
// connect, the licenses and categories their account offers, the Figshare
// license matching the batch license, and each poster's Figshare state.
import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import type {
  FigshareCategory,
  FigshareLicense,
} from "~~/server/utils/figshareClient";
import { posterIdsFromBulkSubmissionSummary } from "~~/server/utils/bulkImportDashboard";
import {
  figshareCategoryIdsForDomain,
  majorityDomain,
} from "~~/server/utils/figshareDomainCategory";

// draft-new: a new item not published yet. draft: an existing item being
// updated. Either way only the owner can open it, on its private page.
function isFigshareDraftStatus(status: string) {
  return status === "draft-new" || status === "draft";
}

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

  const job = await prisma.bulkSubmission.findFirst({
    where: { id: jobId, userId },
    select: { submissionSummary: true },
  });

  if (!job) {
    throw createError({
      statusCode: 404,
      statusMessage: "Bulk import not found",
    });
  }

  const posterIds = posterIdsFromBulkSubmissionSummary(job.submissionSummary);
  const posters = await prisma.poster.findMany({
    where: { id: { in: posterIds }, userId },
    include: {
      posterMetadata: true,
      figshareDeposition: {
        select: {
          articleId: true,
          status: true,
          publicUrl: true,
          lastPublishedDoi: true,
          updated: true,
        },
      },
      zenodoDepositions: { select: { status: true } },
    },
  });

  // One license for the whole batch, chosen in the license step. A run saves
  // the license it used on each poster it finishes, and a failed new item
  // leaves no deposition behind. So once a run has finished some posters,
  // their license wins, and a retry after a reload keeps the batch on it.
  const [licenseUsedOnFigshare] = posters
    .flatMap((poster) => {
      const license = poster.posterMetadata?.license?.trim();
      const deposition = poster.figshareDeposition;

      return license && deposition
        ? [{ license, updated: deposition.updated }]
        : [];
    })
    .sort((a, b) => b.updated.getTime() - a.updated.getTime());
  const summary = (job.submissionSummary ?? {}) as BulkImportSubmissionSummary;
  const batchLicense =
    licenseUsedOnFigshare?.license ||
    summary.uniformLicense?.trim() ||
    posters.find((poster) => poster.posterMetadata?.license?.trim())
      ?.posterMetadata?.license ||
    null;

  const site = await figshareSiteStatus();
  const base = {
    ...site,
    batchLicense,
    posters: posters.map((poster) => ({
      posterId: poster.id,
      published: poster.status === "published",
      publishedOnZenodo: poster.zenodoDepositions?.status === "published",
      figshare: poster.figshareDeposition
        ? {
            articleId: poster.figshareDeposition.articleId,
            status: poster.figshareDeposition.status,
            url: poster.figshareDeposition.publicUrl,
            doi: poster.figshareDeposition.lastPublishedDoi,
            // Only while runs make private drafts (any site but production,
            // or Figshare set to drafts only), so live publishing is
            // unchanged.
            privateUrl:
              site.draftOnly &&
              isFigshareDraftStatus(poster.figshareDeposition.status)
                ? `${figshareWebEndpoint()}/account/articles/${poster.figshareDeposition.articleId}`
                : null,
          }
        : null,
      missing: figshareMissingDetails(poster),
    })),
  };

  if (!site.configured || site.paused) {
    return { ...base, connected: false };
  }

  const status = await getFigshareConnectionStatus(userId);
  const { token, rawAccount, ...connection } = status;

  if (!status.connected || !token || !rawAccount) {
    return { ...base, ...connection };
  }

  let licenses: FigshareLicense[] = [];
  let categories: FigshareCategory[] = [];

  try {
    ({ licenses, categories } = await figshareAccountOptions(
      token,
      rawAccount.institution_id ?? 0,
    ));
  } catch (error) {
    console.warn(
      `[Figshare] Could not load licenses or categories: ${error instanceof Error ? error.message : error}`,
    );

    return {
      ...base,
      ...connection,
      optionsError: FIGSHARE_OPTIONS_ERROR,
    };
  }

  return {
    ...base,
    ...connection,
    ...figshareFormChoices(licenses, categories),
    suggestedLicenseId:
      matchFigshareLicense(batchLicense, licenses)?.value ?? null,
    // The batch shares one set of categories, so it starts from the one
    // closest to the domain most of its posters have. Posters are read in
    // the batch's order so a tie always goes the same way.
    suggestedCategoryIds: figshareCategoryIdsForDomain(
      majorityDomain(
        posterIds.map(
          (id) =>
            posters.find((poster) => poster.id === id)?.posterMetadata?.domain,
        ),
      ),
      categories,
    ),
  };
});

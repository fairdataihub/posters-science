import { collectionPath } from "#shared/utils/collection";
import {
  bulkSubmissionHasActiveExtraction,
  posterIdsFromBulkSubmissionSummary,
  posterIdsHiddenByInProgressBulkBatches,
  posterIdsHiddenFromBulkDashboard,
  posterIdsWithActiveExtractionJob,
  repairDownloadedPostersInActiveBulkBatches,
  splitBulkSubmissionsForDashboard,
} from "~~/server/utils/bulkImportDashboard";
import { orderedBulkImportPosterEntries } from "~~/server/utils/bulkImportOrderedPosters";
import { tryCompleteBulkBatchIfReady } from "~~/server/utils/bulkImportZenodoBatchCompletion";
import { loadBulkZenodoFileEmbargoDays } from "~~/server/utils/bulkImportZenodoEmbargo";
import {
  claimedPosterVersionsWhere,
  posterLicenseBucket,
  posterRepository,
} from "~~/server/utils/dashboardPublished";
import { dashboardHold } from "~~/server/utils/bulkWorksheetHold";

import {
  posterCountsAsDashboardInProgress,
  resolvePosterZenodoFilesEmbargoUntil,
} from "~~/server/utils/posterZenodoFilesEmbargo";

const posterInclude = {
  posterMetadata: {
    select: {
      publisher: true,
      publicationYear: true,
      doi: true,
      license: true,
      version: true,
    },
  },
  extractionJob: {
    select: {
      id: true,
      status: true,
      completed: true,
      fileUploaded: true,
      error: true,
      // The dashboard shows how long a draft has been preparing, so the
      // panel can report elapsed time without waiting for its first poll.
      created: true,
      updated: true,
    },
  },
  zenodoDepositions: {
    select: {
      depositionId: true,
      status: true,
      lastPublishedZenodoDoi: true,
      filesEmbargoUntil: true,
    },
  },
  // Institutional Figshare portals mint DOIs under their own prefix, so the
  // dashboard's Repository filter checks this record too.
  figshareDeposition: { select: { status: true } },
} as const;

const bulkDashboardSelect = {
  id: true,
  name: true,
  wizardStep: true,
  status: true,
  posterCount: true,
  submissionSummary: true,
  created: true,
  updated: true,
  completedAt: true,
  collection: {
    select: { id: true, profileId: true, slug: true, name: true },
  },
  worksheetHeldAt: true,
  worksheetHoldReason: true,
  worksheetHoldPlatform: true,
} as const;

async function loadBulkDashboardRows(userId: string) {
  const allRows = await prisma.bulkSubmission.findMany({
    where: { userId },
    orderBy: { updated: "desc" },
    select: bulkDashboardSelect,
  });

  const { inProgress, completed, statusByPosterId } =
    await splitBulkSubmissionsForDashboard(userId, allRows);

  await repairDownloadedPostersInActiveBulkBatches(
    userId,
    inProgress,
    statusByPosterId,
  );

  return {
    bulkSubmissionRows: inProgress,
    completedBulkSubmissionRows: completed,
    statusByPosterId,
  };
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);

  const { user } = session;
  const userId = user.id;

  const loaded = await loadBulkDashboardRows(userId);
  let { bulkSubmissionRows, completedBulkSubmissionRows } = loaded;
  const { statusByPosterId } = loaded;

  // A batch can complete only once every poster is published, so only those
  // batches get the full check (it also waits out file embargoes, which end
  // with no event of their own). The checks are independent and run together.
  const completionChecks = await Promise.all(
    bulkSubmissionRows
      .filter((bulk) => {
        if (bulk.status !== "processing") return false;
        const entries = orderedBulkImportPosterEntries(bulk.submissionSummary);

        return (
          entries.length > 0 &&
          entries.every(
            (entry) => statusByPosterId.get(entry.posterId) === "published",
          )
        );
      })
      .map((bulk) => tryCompleteBulkBatchIfReady(userId, bulk.id)),
  );
  if (completionChecks.some((check) => check.markedComplete)) {
    ({ bulkSubmissionRows, completedBulkSubmissionRows } =
      await loadBulkDashboardRows(userId));
  }

  const bulkPosterIds = [
    ...new Set(
      bulkSubmissionRows.flatMap((bulk) =>
        posterIdsFromBulkSubmissionSummary(bulk.submissionSummary),
      ),
    ),
  ];

  // None of these depend on each other, so they are fetched together.
  const [
    posterRows,
    embargoDays,
    claimed,
    activeExtractionPosterIds,
    bulkHiddenPosterIds,
  ] = await Promise.all([
    prisma.poster.findMany({
      include: posterInclude,
      where: {
        userId,
        NOT: { extractionJob: { is: { status: "staged" } } },
      },
      orderBy: {
        updated: "desc",
      },
    }),
    loadBulkZenodoFileEmbargoDays(userId),
    loadClaimedPosters(userId),
    posterIdsWithActiveExtractionJob(bulkPosterIds),
    posterIdsHiddenFromBulkDashboard(
      userId,
      bulkSubmissionRows,
      completedBulkSubmissionRows,
    ),
  ]);

  const families = new Map<number, typeof posterRows>();

  for (const poster of posterRows) {
    const rootId = posterFamilyRootId(poster);
    const family = families.get(rootId) ?? [];
    family.push(poster);
    families.set(rootId, family);
  }

  const familyDetails = new Map<
    number,
    {
      latestPublishedId: number | null;
      publishedCount: number;
      activeVersionDraft: {
        id: number;
        versionSequence: number;
        imageUrl: string;
        title: string;
        description: string;
        extractionJob: (typeof posterRows)[number]["extractionJob"];
      } | null;
    }
  >();

  for (const [rootPosterId, family] of families.entries()) {
    const ordered = [...family].sort(
      (a, b) => b.versionSequence - a.versionSequence,
    );
    const latestPublished = ordered.find(
      (poster) => poster.status === "published",
    );
    const activeVersionDraft = ordered.find(
      (poster) => poster.id !== rootPosterId && poster.status !== "published",
    );

    familyDetails.set(rootPosterId, {
      latestPublishedId: latestPublished?.id ?? null,
      publishedCount: family.filter((poster) => poster.status === "published")
        .length,
      activeVersionDraft: activeVersionDraft
        ? {
            id: activeVersionDraft.id,
            versionSequence: activeVersionDraft.versionSequence,
            imageUrl: activeVersionDraft.imageUrl,
            title: activeVersionDraft.title,
            description: activeVersionDraft.description,
            extractionJob: activeVersionDraft.extractionJob,
          }
        : null,
    });
  }

  const zenodoFilesEmbargoUntilByPosterId = new Map(
    posterRows.map((poster) => [
      poster.id,
      resolvePosterZenodoFilesEmbargoUntil(poster, embargoDays),
    ]),
  );

  // The bulk upload each poster family came from, for the Published tab's
  // filter. A bulk upload lists the posters it created, which are the first
  // version of each family, so later versions are matched through the root.
  const bulkSubmissionByRootId = new Map<
    number,
    { id: string; name: string }
  >();

  for (const bulk of [...bulkSubmissionRows, ...completedBulkSubmissionRows]) {
    for (const posterId of posterIdsFromBulkSubmissionSummary(
      bulk.submissionSummary,
    )) {
      bulkSubmissionByRootId.set(posterId, { id: bulk.id, name: bulk.name });
    }
  }

  const owned = posterRows.map((poster) => {
    const rootPosterId = posterFamilyRootId(poster);
    const details = familyDetails.get(rootPosterId)!;
    const isLatestPublished = details.latestPublishedId === poster.id;

    return {
      ...poster,
      rootPosterId,
      versionCount: details.publishedCount,
      isLatestPublished,
      zenodoFilesEmbargoUntil:
        zenodoFilesEmbargoUntilByPosterId.get(poster.id) ?? null,
      // Only the latest published record owns the family-level edit action.
      // Drafts are returned separately so each dashboard card has one state.
      activeVersionDraft: isLatestPublished ? details.activeVersionDraft : null,
      claimed: false,
      claimedAt: null as Date | null,
      bulkSubmission: bulkSubmissionByRootId.get(rootPosterId) ?? null,
      // For the Published filters.
      repository: posterRepository(poster),
      licenseBucket: posterLicenseBucket(poster.posterMetadata?.license),
    };
  });

  // Claimed posters sit among the user's own published posters, placed by
  // when they were claimed rather than when the record was last imported.
  const activity = (poster: { claimedAt: Date | null; updated: Date }) =>
    (poster.claimedAt ?? poster.updated).getTime();

  const posters = [...owned, ...claimed].sort(
    (a, b) => activity(b) - activity(a),
  );

  const mapBulkSubmissionRow = (
    bulk: (typeof bulkSubmissionRows)[number] & { completedAt?: Date | null },
  ) => ({
    id: bulk.id,
    name: bulk.name,
    wizardStep: bulk.wizardStep,
    status: bulk.status,
    posterCount: bulk.posterCount,
    hasActiveExtraction:
      bulk.status === "processing" &&
      bulkSubmissionHasActiveExtraction(
        bulk.submissionSummary,
        activeExtractionPosterIds,
      ),
    createdAt: bulk.created.toISOString(),
    updatedAt: bulk.updated.toISOString(),
    completedAt: bulk.completedAt?.toISOString() ?? null,
    collection: bulk.collection
      ? {
          id: bulk.collection.id,
          path: collectionPath(bulk.collection.profileId, bulk.collection.slug),
          name: bulk.collection.name,
        }
      : null,
    hold: dashboardHold(bulk),
  });

  const bulkSubmissions = bulkSubmissionRows.map(mapBulkSubmissionRow);

  const completedBulkSubmissions =
    completedBulkSubmissionRows.map(mapBulkSubmissionRow);

  const activeBulkManagedPosterIds = [
    ...posterIdsHiddenByInProgressBulkBatches(bulkSubmissionRows),
  ];

  const inProgressFeed = [
    ...owned
      .filter(
        (poster) =>
          posterCountsAsDashboardInProgress(
            poster.status,
            poster.zenodoFilesEmbargoUntil,
          ) && !bulkHiddenPosterIds.has(poster.id),
      )
      .map((poster) => ({
        type: "poster" as const,
        posterId: poster.id,
        updatedAt:
          poster.updated instanceof Date
            ? poster.updated.toISOString()
            : String(poster.updated),
      })),
    ...bulkSubmissions.map((bulk) => ({
      type: "bulkSubmission" as const,
      bulkSubmissionId: bulk.id,
      updatedAt: bulk.updatedAt,
    })),
  ].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  return {
    posters,
    bulkSubmissions,
    completedBulkSubmissions,
    inProgressFeed,
    activeBulkManagedPosterIds,
  };
});

/**
 * Auto-indexed posters the user claimed as an author, each as its latest
 * published version and shaped like an owned published poster so the
 * dashboard can list them together. Retired posters are included and show as
 * tombstoned, like the user's own. Only the team can restore them.
 */
async function loadClaimedPosters(userId: string) {
  const claims = await prisma.posterClaim.findMany({
    where: { userId },
    select: { posterId: true, created: true },
  });

  if (claims.length === 0) return [];

  const claimedAt = new Map(
    claims.map((claim) => [claim.posterId, claim.created]),
  );
  const rootIds = [...claimedAt.keys()];

  const versions = await prisma.poster.findMany({
    include: posterInclude,
    where: claimedPosterVersionsWhere(userId, rootIds),
    orderBy: { versionSequence: "desc" },
  });

  const latestByRoot = new Map<number, (typeof versions)[number]>();

  for (const version of versions) {
    const rootId = posterFamilyRootId(version);

    // Ordered by sequence, so the first one seen is the newest.
    if (!latestByRoot.has(rootId)) latestByRoot.set(rootId, version);
  }

  return [...latestByRoot.entries()].map(([rootPosterId, poster]) => ({
    ...poster,
    rootPosterId,
    versionCount: 1,
    isLatestPublished: true,
    zenodoFilesEmbargoUntil: null as string | null,
    activeVersionDraft: null,
    claimed: true,
    claimedAt: claimedAt.get(rootPosterId) ?? null,
    bulkSubmission: null as { id: string; name: string } | null,
    repository: posterRepository(poster),
    licenseBucket: posterLicenseBucket(poster.posterMetadata?.license),
  }));
}

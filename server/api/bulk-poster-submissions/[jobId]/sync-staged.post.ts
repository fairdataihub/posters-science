import { bulkStorageWarning } from "#shared/utils/bulkStorageWarning";
import type { BulkStorageSyncResponse } from "#shared/types/bulkStorageSync";
import type { BulkImportStagedPoster } from "#shared/types/bulkPosterSubmissionJob";
import {
  isAllowedPosterFile,
  MAX_POSTER_FILE_SIZE_BYTES,
} from "#shared/utils/posterFile";
import {
  bulkImportFolderExtension,
  bulkImportPostersPrefix,
} from "~~/server/utils/bulkImportBunnyPaths";
import {
  BunnyStorageListError,
  listBunnyStorageObjects,
} from "~~/server/utils/bunnyStorageList";
import { getBulkPosterSubmissionJobRepository } from "~~/server/utils/bulkPosterSubmissionJobs";

function fileNameFromObjectPath(filePath: string) {
  const segments = filePath.split("/");

  return segments[segments.length - 1] ?? filePath;
}

export default defineEventHandler(
  async (event): Promise<BulkStorageSyncResponse> => {
    const session = await requireDbUserSession(event);
    const jobId = getRouterParam(event, "jobId");

    if (!jobId) {
      throw createError({
        statusCode: 400,
        statusMessage: "Job id is required",
      });
    }

    const repository = getBulkPosterSubmissionJobRepository();
    const job = await repository.getByIdForUser(jobId, session.user.id);

    if (!job) {
      throw createError({
        statusCode: 404,
        statusMessage: "Batch not found",
      });
    }

    const config = useRuntimeConfig();
    const { bunnyPrivateStorage, bunnyPrivateStorageKey } = config;
    const siteEnv = config.siteEnv || config.public.siteEnv;

    if (!bunnyPrivateStorage || !bunnyPrivateStorageKey) {
      return {
        stagedPosters: job.stagedPosters,
        syncedFromStorage: false,
        storageWarning: bulkStorageWarning("unconfigured", siteEnv),
      };
    }

    const folderExtension = bulkImportFolderExtension(siteEnv);
    const postersPrefix = bulkImportPostersPrefix(folderExtension, jobId);

    let storedObjects;
    try {
      storedObjects = await listBunnyStorageObjects(
        bunnyPrivateStorage,
        bunnyPrivateStorageKey,
        postersPrefix,
      );
    } catch (error) {
      // A failed list must never be treated as an empty folder or overwrite the
      // saved snapshot. Resume remains available while storage is repaired.
      const authFailure =
        error instanceof BunnyStorageListError &&
        [401, 403].includes(error.upstreamStatus);

      return {
        stagedPosters: job.stagedPosters,
        syncedFromStorage: false,
        storageWarning: bulkStorageWarning(
          authFailure ? "auth" : "unavailable",
          siteEnv,
          error instanceof BunnyStorageListError
            ? error.upstreamStatus
            : undefined,
        ),
      };
    }

    const posterPaths = storedObjects
      .filter((object) => {
        const fileName = fileNameFromObjectPath(object.path);
        if (!isAllowedPosterFile(fileName, "")) return false;
        if (object.length > MAX_POSTER_FILE_SIZE_BYTES) return false;
        if (object.length === 0) return false;

        return true;
      })
      .map((object) => object.path);

    const previousByPath = new Map(
      job.stagedPosters.map((poster) => [poster.filePath, poster]),
    );

    const staged: BulkImportStagedPoster[] = posterPaths.map((filePath) => {
      const existing = previousByPath.get(filePath);
      const fileName = existing?.fileName ?? fileNameFromObjectPath(filePath);

      return {
        fileName,
        filePath,
        uploadedAt: existing?.uploadedAt ?? new Date().toISOString(),
        posterId: Number(filePath.split("/").at(-2)),
      };
    });

    staged.sort((a, b) =>
      a.fileName.localeCompare(b.fileName, undefined, { sensitivity: "base" }),
    );

    const updated = await repository.updateForUser(jobId, session.user.id, {
      stagedPosters: staged,
      posterCount: staged.length,
    });

    return {
      stagedPosters: updated.stagedPosters,
      syncedFromStorage: true,
    };
  },
);

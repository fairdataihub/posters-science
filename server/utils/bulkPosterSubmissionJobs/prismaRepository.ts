import { createError } from "h3";
import { Prisma } from "#shared/generated/client";
import type { BulkPosterSubmissionJob } from "#shared/types/bulkPosterSubmissionJob";
import type { BulkImportStagedPoster } from "#shared/types/bulkPosterSubmissionJob";
import prisma from "~~/server/utils/prisma";
import { currentWizardRelease } from "~~/server/utils/bulkImportWizardRelease";
import type {
  BulkPosterSubmissionJobRepository,
  CreateBulkPosterSubmissionJobInput,
} from "~~/server/utils/bulkPosterSubmissionJobs/repository.types";
import type { UpdateBulkPosterSubmissionJobBody } from "#shared/types/bulkPosterSubmissionJob";

type BulkSubmissionRow = {
  id: string;
  userId: string;
  name: string;
  wizardStep: string;
  wizardRelease: number | null;
  status: string;
  stagedPosters: unknown;
  posterCount: number | null;
  submissionSummary: unknown;
  error: string | null;
  managedConferenceId: string | null;
  completedAt: Date | null;
  created: Date;
  updated: Date;
};

function parseStagedPosters(value: unknown): BulkImportStagedPoster[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is BulkImportStagedPoster =>
      !!item &&
      typeof item === "object" &&
      "fileName" in item &&
      typeof (item as BulkImportStagedPoster).fileName === "string" &&
      "filePath" in item &&
      typeof (item as BulkImportStagedPoster).filePath === "string" &&
      "uploadedAt" in item &&
      typeof (item as BulkImportStagedPoster).uploadedAt === "string",
  );
}

function toApiJob(record: BulkSubmissionRow): BulkPosterSubmissionJob {
  return {
    id: record.id,
    userId: record.userId,
    name: record.name,
    wizardStep: record.wizardStep as BulkPosterSubmissionJob["wizardStep"],
    wizardRelease: record.wizardRelease,
    status: record.status as BulkPosterSubmissionJob["status"],
    stagedPosters: parseStagedPosters(record.stagedPosters),
    posterCount: record.posterCount,
    submissionSummary: record.submissionSummary ?? null,
    error: record.error,
    managedConferenceId: record.managedConferenceId,
    createdAt: record.created.toISOString(),
    updatedAt: record.updated.toISOString(),
    completedAt: record.completedAt?.toISOString() ?? null,
  };
}

function buildUpdateData(
  patch: UpdateBulkPosterSubmissionJobBody,
): Prisma.BulkSubmissionUpdateInput {
  const data: Prisma.BulkSubmissionUpdateInput = {};

  if (patch.name !== undefined) {
    data.name = patch.name.trim();
  }
  if (patch.wizardStep !== undefined) {
    data.wizardStep = patch.wizardStep;
  }
  if (patch.wizardRelease !== undefined) {
    data.wizardRelease = patch.wizardRelease;
  }
  if (patch.status !== undefined) {
    data.status = patch.status;
  }
  if (patch.stagedPosters !== undefined) {
    data.stagedPosters = patch.stagedPosters as Prisma.InputJsonValue;
  }
  if (patch.posterCount !== undefined) {
    data.posterCount = patch.posterCount;
  }
  if (patch.submissionSummary !== undefined) {
    if (patch.submissionSummary === null) {
      data.submissionSummary = Prisma.JsonNull;
    } else {
      // Prisma JSON fields reject explicit `undefined` property values.
      data.submissionSummary = JSON.parse(
        JSON.stringify(patch.submissionSummary),
      ) as Prisma.InputJsonValue;
    }
  }
  if (patch.error !== undefined) {
    data.error = patch.error;
  }
  if (patch.managedConferenceId !== undefined) {
    data.managedConferenceId = patch.managedConferenceId;
  }
  if (patch.completedAt !== undefined) {
    data.completedAt = patch.completedAt ? new Date(patch.completedAt) : null;
  }

  return data;
}

export const prismaBulkPosterSubmissionJobRepository: BulkPosterSubmissionJobRepository =
  {
    async create(input: CreateBulkPosterSubmissionJobInput) {
      const record = await prisma.bulkSubmission.create({
        data: {
          userId: input.userId,
          name: input.name.trim(),
          wizardStep: "upload",
          // A new batch starts on this release, so it isn't sent back.
          wizardRelease: currentWizardRelease(),
          status: "draft",
          managedConferenceId: input.managedConferenceId ?? null,
          stagedPosters: [],
        },
      });

      return toApiJob(record);
    },

    async getByIdForUser(id, userId) {
      const record = await prisma.bulkSubmission.findFirst({
        where: { id, userId },
      });
      return record ? toApiJob(record) : null;
    },

    async listForUser(userId) {
      const records = await prisma.bulkSubmission.findMany({
        where: { userId },
        orderBy: { updated: "desc" },
      });
      return records.map(toApiJob);
    },

    async updateForUser(id, userId, patch) {
      const existing = await prisma.bulkSubmission.findFirst({
        where: { id, userId },
      });

      if (!existing) {
        throw createError({
          statusCode: 404,
          statusMessage: "Bulk import not found",
        });
      }

      const record = await prisma.bulkSubmission.update({
        where: { id },
        data: buildUpdateData(patch),
      });

      return toApiJob(record);
    },

    async deleteForUser(id, userId) {
      const existing = await prisma.bulkSubmission.findFirst({
        where: { id, userId },
      });

      if (!existing) {
        throw createError({
          statusCode: 404,
          statusMessage: "Bulk import not found",
        });
      }

      await prisma.bulkSubmission.delete({ where: { id } });
    },

    async updateStagedPostersForUser(id, userId, change) {
      return await prisma.$transaction(async (tx) => {
        // Row lock so parallel uploads/deletes on one batch don't clobber
        // each other's stagedPosters.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "BulkSubmission"
          WHERE id = ${id} AND "userId" = ${userId}
          FOR UPDATE`;
        if (!locked.length) {
          throw createError({
            statusCode: 404,
            statusMessage: "Bulk import not found",
          });
        }

        const existing = await tx.bulkSubmission.findUniqueOrThrow({
          where: { id },
        });
        const record = await tx.bulkSubmission.update({
          where: { id },
          data: buildUpdateData(change(toApiJob(existing))),
        });

        return toApiJob(record);
      });
    },
  };

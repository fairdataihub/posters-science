import type {
  WorksheetHoldReason,
  WorksheetHoldStatus,
} from "#shared/types/bulkWorksheetHold";
import { BULK_IMPORT_WIZARD_STEPS } from "#shared/types/bulkImportWizard";
import prisma from "~~/server/utils/prisma";

/**
 * Submission holds. A batch is held while it waits on the team, until an
 * admin releases it (Admin > Submission holds):
 * - worksheet holds: the organizer sent a refused worksheet or an unsupported
 *   platform's to the team. The batch stays on the first step.
 * - data_review: the organizer asked the team about their poster data from
 *   the Review posters spreadsheet. The batch stays on that step and its
 *   poster data can't be edited while the team reviews it.
 * Skipped with the in-memory job repository (tests), which has no database to
 * hold the flag.
 */

/** The step a held batch can't move past. */
const HELD_ON_STEP: Record<WorksheetHoldReason, string> = {
  unsupported_platform: "upload",
  worksheet_error: "upload",
  data_review: "review",
};

const HELD_MESSAGE: Record<WorksheetHoldReason, string> = {
  unsupported_platform:
    "We're setting up your spreadsheet. You can continue once it's ready.",
  worksheet_error:
    "We're setting up your spreadsheet. You can continue once it's ready.",
  data_review:
    "We're reviewing your poster data. You can continue once we've emailed you.",
};

/** Holds saved before the reason was stored were worksheet errors. */
export function holdReason(value: string | null): WorksheetHoldReason {
  return value === "unsupported_platform" || value === "data_review"
    ? value
    : "worksheet_error";
}

/** The batch's hold, limited to `reasons` when given (others read as none). */
export async function holdStatus(
  jobId: string,
  reasons?: WorksheetHoldReason[],
): Promise<WorksheetHoldStatus> {
  const none = { heldAt: null, heldReason: null, heldPlatform: null };
  if (process.env.BULK_SUBMISSION_REPOSITORY === "mock") return none;

  const record = await prisma.bulkSubmission.findUnique({
    where: { id: jobId },
    select: {
      worksheetHeldAt: true,
      worksheetHoldReason: true,
      worksheetHoldPlatform: true,
    },
  });
  if (!record?.worksheetHeldAt) return none;
  const reason = holdReason(record.worksheetHoldReason);
  if (reasons && !reasons.includes(reason)) return none;

  return {
    heldAt: record.worksheetHeldAt.toISOString(),
    heldReason: reason,
    heldPlatform: record.worksheetHoldPlatform ?? null,
  };
}

const stepIndex = (step: string) =>
  BULK_IMPORT_WIZARD_STEPS.findIndex((item) => item.id === step);

/** Refuses moving a held batch past the step it's held on. */
export async function assertCanMoveToStep(jobId: string, wizardStep: string) {
  const { heldReason } = await holdStatus(jobId);
  if (
    heldReason &&
    stepIndex(wizardStep) > stepIndex(HELD_ON_STEP[heldReason])
  ) {
    throw createError({
      statusCode: 409,
      statusMessage: HELD_MESSAGE[heldReason],
    });
  }
}

/** Refuses starting extraction or sending to the team while held. */
export async function assertNotHeld(jobId: string) {
  const { heldReason } = await holdStatus(jobId);
  if (heldReason) {
    throw createError({
      statusCode: 409,
      statusMessage: HELD_MESSAGE[heldReason],
    });
  }
}

/** Refuses changing poster data while the team reviews it. */
export async function assertPosterDataUnlocked(jobId: string) {
  if ((await holdStatus(jobId)).heldReason === "data_review") {
    throw createError({
      statusCode: 423,
      statusMessage:
        "Your poster data is locked while we review it. You can edit it again once we've emailed you.",
    });
  }
}

/** The hold shown on a batch's dashboard card, or null when it isn't held. */
export function dashboardHold(bulk: {
  worksheetHeldAt: Date | null;
  worksheetHoldReason: string | null;
  worksheetHoldPlatform: string | null;
}) {
  if (bulk.worksheetHeldAt) {
    return {
      kind: holdReason(bulk.worksheetHoldReason),
      platform: bulk.worksheetHoldPlatform,
    };
  }

  return null;
}

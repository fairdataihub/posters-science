import * as z from "zod";

/** Ordered steps for the bulk poster import wizard (extend this list as the flow grows). */
export type BulkImportWizardStep =
  | "upload"
  | "conference"
  | "submit"
  | "review"
  | "preview"
  | "publish";

export type BulkImportWizardStepDefinition = {
  id: BulkImportWizardStep;
  label: string;
  /** One-line hint for what the user does on this step. */
  task: string;
};

export const BULK_IMPORT_WIZARD_STEPS: BulkImportWizardStepDefinition[] = [
  {
    id: "upload",
    label: "Upload",
    task: "Name this batch and add its poster files.",
  },
  {
    id: "conference",
    label: "Conference and license",
    task: "These details and the license apply to every poster in the batch.",
  },
  {
    id: "submit",
    label: "Extract details",
    task: "AI reads each poster to fill in its details. You can leave and come back later.",
  },
  {
    id: "review",
    label: "Edit in bulk",
    task: "Check and correct the AI-extracted details for all posters in one spreadsheet. Required fields (*) can also be fixed in the next step, but it may be more convenient to review and address issues in the spreadsheet interface on this step.",
  },
  {
    id: "preview",
    label: "Check each poster",
    task: "Use Edit poster to fix any poster that needs it.",
  },
  {
    id: "publish",
    label: "Publish",
    task: "Choose where to publish your posters.",
  },
];

export const BULK_IMPORT_NAME_MIN_LENGTH = 2;
export const BULK_IMPORT_NAME_MAX_LENGTH = 120;

/**
 * Saved as the name when posters are added before the batch is named (the
 * database needs one). The name field shows it as empty, so it still has to
 * be filled in before continuing.
 */
export const BULK_IMPORT_UNTITLED_NAME = "Untitled batch";

/** The batch name to show in the name field ("" while it is still untitled). */
export function bulkImportEditableName(name: string | null | undefined): string {
  return !name || name === BULK_IMPORT_UNTITLED_NAME ? "" : name;
}

/** Batch name rules for the upload step. */
export const bulkImportNameSchema = z
  .string()
  .trim()
  .min(1, { message: "Batch name is required" })
  .min(BULK_IMPORT_NAME_MIN_LENGTH, {
    message: `Batch name must be ${BULK_IMPORT_NAME_MIN_LENGTH}–${BULK_IMPORT_NAME_MAX_LENGTH} characters`,
  })
  .max(BULK_IMPORT_NAME_MAX_LENGTH, {
    message: `Batch name must be ${BULK_IMPORT_NAME_MAX_LENGTH} characters or fewer`,
  });

const BULK_IMPORT_WIZARD_STEP_SET = new Set<string>(
  BULK_IMPORT_WIZARD_STEPS.map((step) => step.id),
);

export function normalizeBulkImportWizardStep(
  step: string | undefined | null,
): BulkImportWizardStep | undefined {
  if (!step) return undefined;
  // Batches saved on the old License step open on the step it joined.
  if (step === "license") return "conference";
  // Unknown steps return undefined, so callers fall back to the first step.
  if (BULK_IMPORT_WIZARD_STEP_SET.has(step)) {
    return step as BulkImportWizardStep;
  }
  return undefined;
}

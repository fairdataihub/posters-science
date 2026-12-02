/**
 * Why a whole batch is held. Worksheet holds (unsupported_platform,
 * worksheet_error) keep it on the first step; data_review (the organizer asked
 * us about their poster data from the Review Posters spreadsheet) keeps it on
 * that step with editing locked.
 */
export type WorksheetHoldReason =
  | "unsupported_platform"
  | "worksheet_error"
  | "data_review";

/** GET /api/bulk-poster-submissions/:jobId/platform-request */
export type WorksheetHoldStatus = {
  /** The whole batch is held on the first step. */
  heldAt: string | null;
  heldReason: WorksheetHoldReason | null;
  heldPlatform: string | null;
};

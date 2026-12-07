-- When the organizer was emailed that a bulk Zenodo publish run finished.
-- AlterTable
ALTER TABLE "BulkSubmission" ADD COLUMN     "zenodoPublishEmailSentAt" TIMESTAMP(3);

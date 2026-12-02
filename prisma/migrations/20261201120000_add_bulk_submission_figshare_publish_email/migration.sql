-- When the organizer was emailed that a bulk Figshare publish run finished.
-- AlterTable
ALTER TABLE "BulkSubmission" ADD COLUMN     "figsharePublishEmailSentAt" TIMESTAMP(3);

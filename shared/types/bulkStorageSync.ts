import type { BulkImportStagedPoster } from "./bulkPosterSubmissionJob";
export type BulkStorageWarning = {
  code: "auth" | "unconfigured" | "unavailable";
  title: string;
  message: string;
  retryLabel: string;
  showContactSupport: boolean;
};
export type BulkStorageSyncResponse = {
  stagedPosters: BulkImportStagedPoster[];
  syncedFromStorage: boolean;
  storageWarning?: BulkStorageWarning;
};

<script setup lang="ts">
import type { BulkStorageWarning } from "#shared/types/bulkStorageSync";
import { bulkStorageWarning } from "#shared/utils/bulkStorageWarning";
import { posterFileIcon } from "~/utils/posterFileIcon";
import type { ColumnDef } from "@tanstack/vue-table";
import {
  ALLOWED_POSTER_FILE_LABEL,
  MAX_POSTER_FILE_SIZE_LABEL,
  posterFileRejectionReason,
} from "#shared/utils/posterFile";
import {
  posterUploadBaseName,
  posterUploadPathHint,
} from "#shared/utils/bulkPosterUploadFileName";
import {
  applyBulkImportConferenceToForm,
  bulkImportConferenceFormValid,
  bulkImportConferenceFromForm,
  bulkImportConferenceYearMismatch,
  emptyBulkImportConferenceForm,
  type BulkImportConferenceFormState,
} from "#shared/types/bulkImportConference";
import { z } from "zod";
import { CalendarDate } from "@internationalized/date";
import {
  BULK_IMPORT_UNTITLED_NAME,
  bulkImportEditableName,
  bulkImportNameSchema,
  normalizeBulkImportWizardStep,
} from "#shared/types/bulkImportWizard";
import {
  StrictConferenceSchema,
  SUGGESTED_LICENSE_IDS,
} from "~/utils/poster_schema";
import DateRangePicker from "~/components/ui/DateRangePicker.vue";
import { useConferenceDateRangePicker } from "~/composables/useConferenceDateRangePicker";
import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import {
  BULK_IMPORT_ACCEPTABLE_LICENSES,
  bulkImportLicenseInfoUrl,
} from "#shared/data/bulkImportAcceptableLicenses";
import identifierTypes from "@/assets/data/identifier-types.json";
import type { BulkImportWizardStep } from "#shared/types/bulkImportWizard";
import type {
  BulkImportStagedPoster,
  BulkPosterSubmissionJob,
} from "#shared/types/bulkPosterSubmissionJob";
import type {
  BulkImportBatchItem,
  BulkImportBatchItemStatus,
  BulkImportSubmissionRow,
} from "#shared/types/conferenceBulkImport";
import { buildSubmissionRowsFromSeparateUpload } from "~/utils/conferenceBulkImportSubmissions";
import { buildSpreadsheetRowsForUniformLicense } from "~/utils/conferenceImportSpreadsheet";
import type { UpdateBulkJobBody } from "~~/server/utils/bulkJobPatchBody";
import {
  createBulkPosterSubmissionJob,
  getBulkPosterSubmissionJob,
  syncBulkStagedPostersFromStorage,
  updateBulkPosterSubmissionJob,
  deleteAllBulkStagedPosters,
  deleteBulkStagedPoster,
  uploadBulkPosterSubmissionFile,
  submitBulkPosterSubmissionJob,
  applyBulkSubmissionMetadataToPosters,
  discardFailedBulkExtractions,
  getBulkImportExtractionStatus,
  stopBulkExtractions,
  resumeBulkExtractions,
} from "~/utils/bulkPosterSubmissionJobClient";
import { BULK_EXTRACTION_STOPPED_ERROR } from "#shared/bulkImportStopExtraction";
import {
  BULK_POSTER_UPLOAD_ACCEPT,
  expandBulkPosterUploadSelection,
  isBulkPosterArchive,
  isPosterWorksheetFile,
  readBulkPosterUploadDataTransfer,
} from "~/utils/bulkPosterUploadExpansion";
import { shareBulkCompletionPath, shareNewBulkPath } from "~/utils/sharePaths";
import {
  lookupWorksheetOrcids,
  worksheetOrcidsLeft,
} from "~/utils/worksheetOrcids";
import BulkImportMetadataReview from "~/components/conferences/BulkImportMetadataReview.vue";
import type { PreviewValidationGroup } from "~/components/conferences/BulkImportMetadataReview.vue";
import type { BulkImportStepBlock } from "~/composables/useBulkImportWizard";
import BulkImportSpreadsheetStep from "~/components/conferences/BulkImportSpreadsheetStep.vue";
import BulkImportPublishStep from "~/components/conferences/BulkImportPublishStep.vue";
import BulkPosterSheetMapping from "~/components/conferences/BulkPosterSheetMapping.vue";
import CompletionEmailNotice from "~/components/share/CompletionEmailNotice.vue";
import type { FeatureFlags } from "#shared/utils/features";

const router = useRouter();
// Optional poster information sheet on the posters step (feature flag).
const { data: featureFlags } = useLazyFetch<FeatureFlags>("/api/features", {
  server: false,
});
/** The flags, waiting for them if the lazy fetch hasn't returned yet. */
async function currentFeatureFlags(): Promise<FeatureFlags | null> {
  if (featureFlags.value) return featureFlags.value;
  try {
    return await $fetch<FeatureFlags>("/api/features");
  } catch {
    return null;
  }
}
const posterSheetRef = ref<InstanceType<typeof BulkPosterSheetMapping> | null>(
  null,
);
const route = useRoute();

function fetchErrorStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  if ("statusCode" in error && typeof error.statusCode === "number") {
    return error.statusCode;
  }
  if (
    "data" in error &&
    error.data &&
    typeof error.data === "object" &&
    "statusCode" in error.data &&
    typeof (error.data as { statusCode: unknown }).statusCode === "number"
  ) {
    return (error.data as { statusCode: number }).statusCode;
  }

  return undefined;
}

function fetchErrorDescription(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  if ("data" in error && error.data && typeof error.data === "object") {
    const data = error.data as { message?: string; statusMessage?: string };

    return data.message ?? data.statusMessage;
  }
  if ("statusMessage" in error && typeof error.statusMessage === "string") {
    return error.statusMessage;
  }

  if ("message" in error && typeof error.message === "string")
    return error.message;

  return undefined;
}

const props = defineProps<{
  initialJobId?: string;
  initialImportName?: string;
  initialStep?: BulkImportWizardStep;
  initialStagedPosters?: BulkImportStagedPoster[];
  resumeLoading?: boolean;
}>();

const emit = defineEmits<{
  /** The job row was created here, on the first upload. */
  "job-created": [jobId: string];
}>();

const toast = useToast();

const stagedPosters = ref<BulkImportStagedPoster[]>([]);

const POSTER_ONLY_HINT = `${ALLOWED_POSTER_FILE_LABEL}, up to ${MAX_POSTER_FILE_SIZE_LABEL} each. ZIP, 7z, RAR and TAR archives work too.`;

const validatePosterFile = (file: File) =>
  posterFileRejectionReason({
    name: posterUploadBaseName(posterUploadPathHint(file)),
    type: file.type,
    size: file.size,
  });

/**
 * Worksheets dropped with the posters go to Poster worksheets, so the poster
 * drop takes them (and the file picker lists them) when that section is on.
 */
const worksheetsWithPosters = computed(
  () => !!featureFlags.value?.poster_sheet_mapping,
);
const posterUploadAccept = computed(() =>
  worksheetsWithPosters.value
    ? `${BULK_POSTER_UPLOAD_ACCEPT},.xlsx,.xlsm,.xls,.csv,.tsv`
    : BULK_POSTER_UPLOAD_ACCEPT,
);

function validatePosterUploadFile(file: File): string | null {
  if (worksheetsWithPosters.value && isPosterWorksheetFile(file.name)) {
    return null;
  }
  if (isBulkPosterArchive(file.name)) {
    if (file.size === 0) {
      return "File is empty. Choose a different file.";
    }

    return null;
  }

  const rejection = validatePosterFile(file);
  if (rejection && file.webkitRelativePath) {
    return null;
  }

  return rejection;
}

function notifySkippedBulkPosterUploads(
  skipped: { name: string; reason: string }[],
) {
  if (skipped.length === 0) return;

  const first = skipped[0]!;
  const extra = skipped.length - 1;

  toast.add({
    title:
      skipped.length === 1 ? "File skipped" : `${skipped.length} files skipped`,
    description:
      extra > 0
        ? `${first.name}: ${first.reason} (+${extra} more)`
        : `${first.name}: ${first.reason}`,
    color: "warning",
  });
}

function onPosterFilesRejected(rejections: { file: File; reason: string }[]) {
  const first = rejections[0];
  if (!first) return;

  toast.add({
    title: "File not accepted",
    description: `${first.file.name}: ${first.reason}`,
    color: "error",
  });
}

type PosterListRow = {
  id: string;
  fileName: string;
  filePath?: string;
  status: "queued" | "uploading" | "saving" | "stored";
};

type FailedPosterUploadRow = {
  fileName: string;
  error: string;
  /** Kept so the upload can be retried; gone after a page reload. */
  file?: File;
};

/** Case-insensitive, with numbers in number order: "Poster 2" before "Poster 10". */
function compareFileNames(a: string, b: string) {
  return a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
}

const posterFileUploadRef = ref<{ clearFiles: () => void } | null>(null);
const posterRowStatus = ref<
  Record<
    string,
    {
      status: "queued" | "uploading" | "saving" | "error";
      error?: string;
      file?: File;
    }
  >
>({});
const activePosterUploads = ref(0);
const posterUploadQueueTotal = ref(0);
const posterUploadQueueNames = ref(new Set<string>());
const posterUploadSuccessfulNames = ref(new Set<string>());
const posterUploadWorkersRunning = ref(false);
const pendingPosterUploadFiles: File[] = [];
const archiveProgress = ref<{
  archive: string;
  fileName: string;
  completed: number;
  total: number;
} | null>(null);
const posterUploadFailureCount = computed(
  () =>
    Object.entries(posterRowStatus.value).filter(
      ([name, state]) =>
        posterUploadQueueNames.value.has(name) && state.status === "error",
    ).length,
);
const posterUploadQueueFinished = computed(
  () => posterUploadSuccessfulNames.value.size + posterUploadFailureCount.value,
);
const posterSelectionExpanding = ref(false);
/** Progress (0-100) of each in-flight upload, keyed by file name. */
const posterUploadPercents = ref<Record<string, number>>({});
const POSTER_UPLOAD_CONCURRENCY = 3;
/** Paths with a delete in flight (already removed from the list). */
const stagedPosterDeletingPaths = ref(new Set<string>());
const deleteAllPostersModalOpen = ref(false);
const deleteAllPostersLoading = ref(false);
const discardFailedConfirmOpen = ref(false);
const stagedPostersLoading = ref(false);
const storageSyncWarning = ref<BulkStorageWarning | null>(null);
const feedbackOpen = useState("feedbackOpen", () => false);
const storageSyncActions = computed(() => {
  const warning = storageSyncWarning.value;
  if (!warning) return [];

  return [
    {
      label: warning.retryLabel,
      icon: "i-lucide-refresh-cw",
      color: "neutral" as const,
      variant: "outline" as const,
      loading: stagedPostersLoading.value,
      onClick: refreshStagedPostersFromStorage,
    },
    ...(warning.showContactSupport
      ? [
          {
            label: "Contact us",
            icon: "i-lucide-message-circle",
            color: "neutral" as const,
            variant: "outline" as const,
            onClick: () => {
              feedbackOpen.value = true;
            },
          },
        ]
      : []),
  ];
});
const resumeWizardHydrated = ref(false);
const resumeJobLoading = ref(false);

const posterUploadRunning = computed(
  () =>
    posterUploadWorkersRunning.value ||
    activePosterUploads.value > 0 ||
    posterSelectionExpanding.value,
);

const posterUploadProgressVisible = computed(
  () => posterUploadQueueTotal.value > 0 && !deleteAllPostersLoading.value,
);

const posterUploadOverallPercent = computed(() => {
  const total = posterUploadQueueTotal.value;
  if (total === 0) return 0;

  // Only confirmed outcomes complete a file. Transfer progress belongs on each
  // row; sending the request body does not mean storage has accepted the file.
  return Math.round((posterUploadQueueFinished.value / total) * 100);
});

const posterUploadProgressLabel = computed(() => {
  const total = posterUploadQueueTotal.value;
  if (total === 0) return "";

  const uploaded = posterUploadSuccessfulNames.value.size;
  const failed = posterUploadFailureCount.value;
  const remaining = Math.max(0, total - uploaded - failed);

  return `${uploaded} of ${total} uploaded${failed ? `, ${failed} failed` : ""}${remaining ? `, ${remaining} remaining` : ""}`;
});

const stagedPosterFileNames = computed(() =>
  stagedPosters.value.map((poster) => poster.fileName),
);

/**
 * Poster file names for linking a poster sheet: stored posters plus files
 * still uploading, so a sheet dropped mid-upload links to every file. The
 * server re-links rows to the stored names once the uploads land.
 */
const posterSheetFileNames = computed(() => {
  const names = new Map<string, string>();
  for (const name of stagedPosterFileNames.value) {
    names.set(name.toLowerCase(), name);
  }
  for (const [name, state] of Object.entries(posterRowStatus.value)) {
    if (
      ["queued", "uploading", "saving"].includes(state.status) &&
      !names.has(name.toLowerCase())
    ) {
      names.set(name.toLowerCase(), name);
    }
  }

  return [...names.values()];
});

const posterListRows = computed((): PosterListRow[] => {
  const byKey = new Map<string, PosterListRow>();

  for (const poster of stagedPosters.value) {
    byKey.set(poster.fileName.toLowerCase(), {
      id: poster.filePath,
      fileName: poster.fileName,
      filePath: poster.filePath,
      status: "stored",
    });
  }

  for (const [fileName, state] of Object.entries(posterRowStatus.value)) {
    if (state.status === "error") continue;

    const key = fileName.toLowerCase();
    const row = byKey.get(key);
    if (row) {
      row.status = state.status;
    } else {
      byKey.set(key, { id: `upload-${key}`, fileName, status: state.status });
    }
  }

  return [...byKey.values()].sort((a, b) =>
    compareFileNames(a.fileName, b.fileName),
  );
});

/** Uploads that failed, listed apart from the posters that made it in. */
const failedPosterUploadRows = computed((): FailedPosterUploadRow[] =>
  Object.entries(posterRowStatus.value)
    .filter(([, state]) => state.status === "error")
    .map(([fileName, state]) => ({
      fileName,
      error: state.error ?? "Upload failed",
      file: state.file,
    }))
    .sort((a, b) => compareFileNames(a.fileName, b.fileName)),
);

function clearPosterRowStatus(fileName: string) {
  const { [fileName]: _removed, ...rest } = posterRowStatus.value;
  posterRowStatus.value = rest;
}

/** A removed file must also leave the upload summary, including failed rows. */
function forgetPosterUploadProgress(fileName: string) {
  posterUploadQueueNames.value.delete(fileName);
  posterUploadSuccessfulNames.value.delete(fileName);
  const { [fileName]: _removed, ...remaining } = posterUploadPercents.value;
  posterUploadPercents.value = remaining;
  posterUploadQueueTotal.value = posterUploadQueueNames.value.size;
}

function resetPosterUploadProgress() {
  posterUploadQueueNames.value = new Set();
  posterUploadSuccessfulNames.value = new Set();
  posterUploadQueueTotal.value = 0;
  posterUploadPercents.value = {};
}

function dismissFailedPosterUpload(fileName: string) {
  clearPosterRowStatus(fileName);
  forgetPosterUploadProgress(fileName);
}

async function onPosterFilesSelected(files: File[]) {
  if (files.length === 0) return;

  if (!(await ensureJobForUploads())) {
    posterFileUploadRef.value?.clearFiles();

    return;
  }

  const batch = [...files];
  posterFileUploadRef.value?.clearFiles();

  posterSelectionExpanding.value = true;

  let posterFiles: File[] = [];
  let worksheetFiles: File[] = [];

  try {
    const expanded = await expandBulkPosterUploadSelection(batch, {
      keepSheets: worksheetsWithPosters.value,
      onArchiveProgress: (progress) => {
        archiveProgress.value = progress;
      },
    });
    notifySkippedBulkPosterUploads(expanded.skipped);
    posterFiles = expanded.files;
    worksheetFiles = expanded.sheets;
  } catch {
    toast.add({
      title: "Could not read files",
      description:
        "Try again with individual poster files or a smaller archive.",
      color: "error",
    });

    return;
  } finally {
    posterSelectionExpanding.value = false;
    archiveProgress.value = null;
  }

  if (worksheetFiles.length > 0) {
    // The section mounts once the batch exists. The posters from the same
    // drop are named, so the worksheet is checked against them before they
    // start uploading.
    await nextTick();
    posterSheetRef.value?.addFromPosters(
      worksheetFiles,
      posterFiles.map((file) => file.name),
    );
  }

  if (posterFiles.length === 0) {
    return;
  }

  const duplicateEntries: { file: File; existing: BulkImportStagedPoster }[] =
    [];
  const filesToUpload: File[] = [];

  for (const file of posterFiles) {
    const existing = findStagedPosterByFileName(file.name);
    if (existing) {
      duplicateEntries.push({ file, existing });
    } else {
      filesToUpload.push(file);
    }
  }

  if (duplicateEntries.length > 0) {
    const choice = await askDuplicateReplace(
      duplicateEntries.map((entry) => entry.file.name),
    );

    if (choice === "cancel") {
      posterSheetRef.value?.forgetIncomingPosters();

      return;
    }

    if (choice === "replace") {
      try {
        await Promise.all(
          duplicateEntries.map((entry) =>
            deleteBulkStagedPoster(jobId.value!, entry.existing.filePath),
          ),
        );
        const job = await getBulkPosterSubmissionJob(jobId.value!);
        stagedPosters.value = job.stagedPosters ?? [];
        applyBatchStateFromJob(job);
        for (const entry of duplicateEntries) {
          clearPosterRowStatus(entry.file.name);
        }
        filesToUpload.push(...duplicateEntries.map((entry) => entry.file));
      } catch (error) {
        toast.add({
          title: "Could not replace files",
          description:
            fetchErrorDescription(error) ??
            "The existing files could not be removed from storage.",
          color: "error",
        });
        posterSheetRef.value?.forgetIncomingPosters();

        return;
      }
    }
  }

  if (filesToUpload.length === 0) {
    posterSheetRef.value?.forgetIncomingPosters();

    return;
  }

  await uploadPosterFiles(filesToUpload);
}

/** Uploads a few at a time instead of one by one, in the list's order. */
async function uploadPosterFiles(files: File[]) {
  const accepted = files.filter(
    (file) =>
      !["queued", "uploading", "saving"].includes(
        posterRowStatus.value[file.name]?.status ?? "",
      ),
  );
  if (!accepted.length) return;
  if (!posterUploadWorkersRunning.value) {
    posterUploadPercents.value = {};
  }
  for (const file of accepted) {
    posterUploadQueueNames.value.add(file.name);
    posterUploadSuccessfulNames.value.delete(file.name);
    posterRowStatus.value[file.name] = { status: "queued", file };
  }
  posterUploadQueueTotal.value = posterUploadQueueNames.value.size;
  pendingPosterUploadFiles.push(
    ...accepted.sort((a, b) => compareFileNames(a.name, b.name)),
  );
  if (posterUploadWorkersRunning.value) return;
  posterUploadWorkersRunning.value = true;
  const worker = async () => {
    for (
      let file = pendingPosterUploadFiles.shift();
      file;
      file = pendingPosterUploadFiles.shift()
    ) {
      await uploadPosterFileImmediately(file);
    }
  };
  try {
    await Promise.all(
      Array.from(
        {
          length: Math.min(
            POSTER_UPLOAD_CONCURRENCY,
            pendingPosterUploadFiles.length,
          ),
        },
        worker,
      ),
    );
  } finally {
    posterUploadWorkersRunning.value = false;
  }
}

function retryFailedPosterUploads(rows: FailedPosterUploadRow[]) {
  const files = rows.flatMap((row) => (row.file ? [row.file] : []));
  void uploadPosterFiles(files);
}

const uniformLicense = ref<string>("");

/**
 * Bulk keeps its own acceptable license list, grouped like the single-poster
 * picker (LICENSE_OPTIONS_WITH_SUGGESTED): "Suggested" first, then all.
 */
const uniformLicenseSelectItems: {
  type?: "label" | "separator";
  label?: string;
  value?: string;
  /** Page explaining the license, linked from the dropdown. */
  url?: string;
}[] = (() => {
  const items = BULK_IMPORT_ACCEPTABLE_LICENSES.map(({ label, value }) => ({
    label,
    value,
    url: bulkImportLicenseInfoUrl(value),
  }));
  const suggested = SUGGESTED_LICENSE_IDS.flatMap((id) =>
    items.filter((item) => item.value === id),
  );

  return [
    { type: "label" as const, label: "Suggested" },
    ...suggested,
    { type: "separator" as const },
    { type: "label" as const, label: "All Licenses" },
    ...items,
  ];
})();

const submissionRows = ref<BulkImportSubmissionRow[]>([]);
const submissionLoading = ref(false);
/** User confirmed extracted metadata may be inaccurate and needs review. */
const extractionAccuracyConfirmed = ref(false);

const uploadStepComplete = computed(() => stagedPosters.value.length > 0);

const canProceedFromReview = computed(() => {
  if (submissionRows.value.length === 0) return false;

  return submissionRows.value.every((row) => row.status === "ready");
});

const reviewBlockedMessage = computed(() => {
  const statuses = new Set(submissionRows.value.map((row) => row.status));
  if (statuses.has("missing_license") || statuses.has("invalid_license")) {
    return "Choose a license on the License step first.";
  }
  if (statuses.has("missing_file") || submissionRows.value.length === 0) {
    return "Add poster files on the Upload step first.";
  }

  return "Go back to the License step and save it first.";
});

const conferenceIdentifierTypeOptions = identifierTypes.map((entry) => ({
  label: entry.label,
  value: entry.value,
}));

const conferenceForm = reactive<BulkImportConferenceFormState>(
  emptyBulkImportConferenceForm(),
);

const { conferenceDateRange } = useConferenceDateRangePicker({
  startDate: toRef(conferenceForm, "conferenceStartDate"),
  endDate: toRef(conferenceForm, "conferenceEndDate"),
});
const showConferenceIdentifierDetails = computed(
  () => conferenceForm.conferenceIdentifier.trim().length > 0,
);

const conferenceStepComplete = computed(() =>
  bulkImportConferenceFormValid(conferenceForm),
);

const licenseStepComplete = computed(() =>
  Boolean(uniformLicense.value.trim()),
);

watch(
  () => conferenceForm.conferenceIdentifier,
  (identifier) => {
    if (!identifier.trim()) {
      conferenceForm.conferenceIdentifierType = "";
      conferenceForm.conferenceSchemaUri = "";
    }
  },
);

const conferenceYearOptions = Array.from(
  { length: new Date().getFullYear() + 1 - 2000 + 1 },
  (_, i) => new Date().getFullYear() + 1 - i,
).map((y) => ({ label: String(y), value: y }));

/** Once a year is picked, the date picker opens on January 1 of it and hides earlier dates. */
const conferenceYearStart = computed(() =>
  conferenceForm.conferenceYear
    ? new CalendarDate(conferenceForm.conferenceYear, 1, 1)
    : undefined,
);

const batchNameFormSchema = z.object({ importName: bulkImportNameSchema });

const conferenceFormSchema = StrictConferenceSchema.extend({
  conferenceYear: z.number({ error: "Conference year is required" }),
}).refine(
  (form) =>
    !bulkImportConferenceYearMismatch(form as BulkImportConferenceFormState),
  {
    path: ["conferenceStartDate"],
    error: (issue) =>
      `The start date must be in ${(issue.input as BulkImportConferenceFormState).conferenceYear}.`,
  },
);

const licenseFormSchema = z.object({
  uniformLicense: z.string().trim().min(1, { error: "License is required" }),
});

/** The UForm methods the step save handlers use. */
type StepForm = { validate: (opts?: { silent?: boolean }) => Promise<unknown> };
const batchNameFormRef = ref<StepForm | null>(null);
const conferenceFormRef = ref<StepForm | null>(null);
const licenseFormRef = ref<StepForm | null>(null);

/** Show the form's field errors; true when valid (or the form isn't shown). */
async function validateStepForm(form: StepForm | null, valid: boolean) {
  if (!form) return valid;

  return (await form.validate({ silent: true })) !== false;
}

/** UForm state; reactive() keeps it linked to the wizard's own ref. */
const licenseFormState = reactive({ uniformLicense });

/**
 * Saves the conference or license (the server merges it into the job summary)
 * and returns the summary as it was before, to tell whether it changed.
 */
async function mergeJobSubmissionSummary(
  patch: Pick<UpdateBulkJobBody, "conference" | "uniformLicense">,
): Promise<BulkImportSubmissionSummary | undefined> {
  if (!jobId.value) return undefined;

  const job = await getBulkPosterSubmissionJob(jobId.value);
  const existing = (job.submissionSummary ?? {}) as BulkImportSubmissionSummary;

  await updateBulkPosterSubmissionJob(jobId.value, patch);

  return existing;
}

/** Declared before wizard composable (step completion reads batch state). */
const batchItems = ref<BulkImportBatchItem[]>([]);
const metadataRefreshKey = ref(0);
const bulkMetadataValidation = ref({
  allValid: false,
  invalidCount: 0,
  pending: true,
});

function onBulkMetadataValidationChange(payload: {
  allValid: boolean;
  invalidCount: number;
  pending: boolean;
}) {
  bulkMetadataValidation.value = payload;
}

const canContinueFromPreviewStep = computed(
  () =>
    batchHasCompletedExtractions.value &&
    bulkMetadataValidation.value.allValid &&
    !bulkMetadataValidation.value.pending,
);
const batchImportFinished = ref(false);
const batchImportRunning = ref(false);
const batchExtractionStatusesLoading = ref(false);
/**
 * Rows are first built from the saved job (all "waiting in queue"), so the
 * table waits for the first status check instead of flashing those.
 */
const batchExtractionStatusesFetched = ref(false);
const batchHasCompletedExtractions = computed(() =>
  batchItems.value.some((item) => item.status === "completed"),
);

const {
  wizardSteps,
  currentStep,
  currentStepNumber,
  importName,
  importNameTrimmed,
  importNameValid,
  jobId,
  headerTitle,
  canGoToStep,
  stepIsDone,
  stepIsActive,
  setupSaved,
  defineStepHandlers,
  stepTransitionPending,
  openStep,
  continueStep,
  backStep,
  resumeStep,
  BULK_IMPORT_NAME_MAX_LENGTH,
  BULK_IMPORT_NAME_MIN_LENGTH,
} = useBulkImportWizard({
  initialJobId: props.initialJobId,
  initialImportName: props.initialImportName,
  initialStep: normalizeBulkImportWizardStep(props.initialStep),
  onStepOpened: (step) => void persistWizardStep(step),
  onStepBlocked: (block) =>
    toast.add({
      title: block.title,
      description: block.description,
      color: "warning",
    }),
});

/** Batch name UForm state; reactive() keeps it linked to the wizard's ref. */
const batchNameFormState = reactive({ importName });

watch(
  () => props.initialJobId,
  (id) => {
    if (id) jobId.value = id;
  },
  { immediate: true },
);

watch(
  () => props.initialImportName,
  (name) => {
    if (typeof name === "string" && name.length > 0) {
      importName.value = bulkImportEditableName(name);
    }
  },
  { immediate: true },
);

/** Block step UI until a resumed job is fully hydrated (including extraction status). */
const wizardResumePending = computed(
  () => Boolean(props.initialJobId) && !resumeWizardHydrated.value,
);

const posterStorageListLoading = computed(
  () =>
    Boolean(props.resumeLoading) ||
    stagedPostersLoading.value ||
    (Boolean(props.initialJobId) && !resumeWizardHydrated.value),
);

function resolveResumeWizardStep(): BulkImportWizardStep {
  const fromProps = normalizeBulkImportWizardStep(props.initialStep);
  if (fromProps) return fromProps;

  return "upload";
}

function applyLicenseSummaryFromJob(job: BulkPosterSubmissionJob) {
  const summary = job.submissionSummary as BulkImportSubmissionSummary | null;

  if (summary?.uniformLicense?.trim()) {
    uniformLicense.value = summary.uniformLicense;
  } else if (Array.isArray(summary?.licenseSpreadsheetRows)) {
    const rows = summary.licenseSpreadsheetRows as { license?: string }[];
    const firstLicense = rows.find((row) => row.license?.trim())?.license;
    if (firstLicense) uniformLicense.value = firstLicense;
  }

  applyBulkImportConferenceToForm(conferenceForm, summary?.conference);
}

function applyJobSnapshot(job: BulkPosterSubmissionJob) {
  jobId.value = job.id;
  importName.value = bulkImportEditableName(job.name);
  applyLicenseSummaryFromJob(job);
  applyBatchStateFromJob(job);
}

function shouldHydrateExtractionStatuses(
  job: BulkPosterSubmissionJob,
): boolean {
  const summary = job.submissionSummary as BulkImportSubmissionSummary | null;
  const created = summary?.createdPosters ?? [];
  if (created.length === 0) return false;

  return (
    job.status === "processing" ||
    job.status === "completed" ||
    job.status === "failed"
  );
}

function isExtractionProgressWizardStep(step: BulkImportWizardStep): boolean {
  return (
    step === "submit" ||
    step === "review" ||
    step === "preview" ||
    step === "publish"
  );
}

async function loadBatchExtractionStatusesFromItems() {
  if (!batchItems.value.some((item) => item.extractionJobId)) return;

  if (!batchExtractionStatusesLoading.value) {
    batchExtractionStatusesLoading.value = true;
  }

  try {
    await refreshBatchExtractionStatuses();
    scheduleBatchExtractionPolling();
  } finally {
    batchExtractionStatusesLoading.value = false;
  }
}

/**
 * Set when a batch last opened on an older release was sent back to the
 * first step, so the organizer sees steps added since. Shown once.
 */
const releaseResetNotice = ref(false);

async function ensureResumeJobLoaded() {
  const id = props.initialJobId ?? jobId.value;
  if (!id || resumeJobLoading.value) return;

  resumeJobLoading.value = true;
  stagedPosters.value = [];

  try {
    const job = await getBulkPosterSubmissionJob(id);

    if (job.status === "completed") {
      try {
        const completion = await $fetch<{
          awaitingEmbargoRelease?: boolean;
          completedAt?: string | null;
        }>(`/api/bulk-poster-submissions/${job.id}/completion`);
        if (!completion.awaitingEmbargoRelease && completion.completedAt) {
          await navigateTo(shareBulkCompletionPath(job.id));

          return;
        }
      } catch {
        await navigateTo(shareBulkCompletionPath(job.id));

        return;
      }
    }

    let step =
      normalizeBulkImportWizardStep(job.wizardStep) ??
      resolveResumeWizardStep();
    /** Kept at Submit: published, or waiting for an embargo to end. */
    let pinnedToPublish = false;

    if (job.status !== "completed") {
      try {
        const completion = await $fetch<{
          allPublishedOnPlatform?: boolean;
          awaitingEmbargoRelease?: boolean;
        }>(`/api/bulk-poster-submissions/${job.id}/completion`);
        if (
          completion.allPublishedOnPlatform &&
          completion.awaitingEmbargoRelease
        ) {
          step = "publish";
          pinnedToPublish = true;
        }
      } catch {
        // Keep saved wizard step.
      }
    } else {
      step = "publish";
      pinnedToPublish = true;
    }

    // A batch last opened on a lower release (each deploy is one) starts
    // again at the first step, so the organizer walks through any steps
    // added since. Progress is kept; Continue moves forward again. A page
    // loaded before a deploy (lower than the batch) leaves it alone.
    // Only while poster worksheets are on: with the flag off there are no new
    // steps to see, so production batches aren't sent back on every deploy.
    // Unstamped batches are sent back once when the flag is turned on.
    const firstStep = wizardSteps[0]!.id;
    const release = Number(useRuntimeConfig().public.wizardRelease) || 0;
    const flags = await currentFeatureFlags();
    if (flags?.poster_sheet_mapping && (job.wizardRelease ?? -1) < release) {
      const sendBack = !pinnedToPublish && step !== firstStep;
      if (sendBack) {
        step = firstStep;
        releaseResetNotice.value = true;
      }
      void updateBulkPosterSubmissionJob(job.id, {
        releaseSeen: true,
        ...(sendBack && { wizardStep: firstStep }),
      }).catch(() => {
        // Seen again next time; nothing is lost.
      });
    }

    if (
      shouldHydrateExtractionStatuses(job) &&
      isExtractionProgressWizardStep(step)
    ) {
      batchExtractionStatusesLoading.value = true;
    }

    applyJobSnapshot(job);
    await resumeStep(step);
    resumeWizardHydrated.value = true;

    const path = shareNewBulkPath({ jobId: job.id });
    if (typeof path !== "string" && route.query.jobId !== job.id) {
      await router.replace(path);
    }
  } catch {
    resumeWizardHydrated.value = true;
  } finally {
    resumeJobLoading.value = false;
    batchExtractionStatusesLoading.value = false;
  }
}

watch(
  () => props.initialJobId,
  (id) => {
    if (!id) {
      resumeWizardHydrated.value = false;
      stagedPosters.value = [];

      return;
    }
    resumeWizardHydrated.value = false;
    void ensureResumeJobLoaded();
  },
  { immediate: true },
);

const currentStepTask = computed(
  () => wizardSteps.find((step) => step.id === currentStep.value)?.task ?? "",
);

const batchNameSaving = ref(false);

const stepperScrollRef = ref<HTMLElement | null>(null);
const stepItemEls = ref<(HTMLElement | null)[]>([]);

function setStepItemEl(el: unknown, index: number) {
  stepItemEls.value[index] = el instanceof HTMLElement ? el : null;
}

/** Keep the active step in the second slot: one prior step visible, rest ahead. */
function scrollActiveStepToSecondSlot(behavior: ScrollBehavior = "smooth") {
  const container = stepperScrollRef.value;
  if (!container) return;

  const activeIndex = wizardSteps.findIndex(
    (step) => step.id === currentStep.value,
  );
  if (activeIndex < 0) return;

  const previousEl =
    activeIndex > 0 ? stepItemEls.value[activeIndex - 1] : null;

  let targetLeft = 0;

  if (previousEl) {
    const containerRect = container.getBoundingClientRect();
    const previousRect = previousEl.getBoundingClientRect();
    targetLeft =
      container.scrollLeft + (previousRect.left - containerRect.left);
  }

  const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
  container.scrollTo({
    left: Math.min(Math.max(0, targetLeft), maxScroll),
    behavior,
  });
}

/**
 * While a resumed job is loading, the step is not known yet (it starts at the
 * default and then jumps). Show every tab neutral until it is, so highlights
 * and checkmarks don't flicker.
 */
function stepShownActive(step: BulkImportWizardStep) {
  return !wizardResumePending.value && stepIsActive(step);
}

function stepShownDone(step: BulkImportWizardStep) {
  return !wizardResumePending.value && stepIsDone(step);
}

watch(currentStep, () => {
  if (wizardResumePending.value) return;
  nextTick(() => scrollActiveStepToSecondSlot());
});

// Jump (no animation) to the resumed step once it is known.
watch(wizardResumePending, (pending, wasPending) => {
  if (wasPending && !pending) {
    nextTick(() => scrollActiveStepToSecondSlot("instant"));
  }
});

onMounted(() => {
  nextTick(() => scrollActiveStepToSecondSlot("instant"));
});

async function persistWizardStep(step: BulkImportWizardStep) {
  if (!jobId.value) return;

  try {
    await updateBulkPosterSubmissionJob(jobId.value, { wizardStep: step });
  } catch {
    toast.add({
      title: "Could not save progress",
      description: "Your step change was not saved. Try again in a moment.",
      color: "warning",
    });
  }
}

async function refreshStagedPostersFromStorage() {
  if (!jobId.value || stagedPostersLoading.value) return;

  stagedPostersLoading.value = true;

  try {
    const result = await syncBulkStagedPostersFromStorage(jobId.value);
    stagedPosters.value = result.stagedPosters;
    storageSyncWarning.value =
      result.storageWarning ??
      (result.syncedFromStorage ? null : bulkStorageWarning("unavailable"));
  } catch {
    storageSyncWarning.value = bulkStorageWarning("unavailable");
    try {
      const job = await getBulkPosterSubmissionJob(jobId.value);
      stagedPosters.value = job.stagedPosters ?? [];
    } catch {
      // Keep the last known list if sync and fetch both fail.
    }
  } finally {
    stagedPostersLoading.value = false;
  }
}

watch(
  () => route.fullPath,
  () => {
    if (currentStep.value === "preview") {
      metadataRefreshKey.value += 1;
    }
  },
);

onBeforeUnmount(() => {
  stopBatchExtractionPolling();
});

async function persistSetupJob(): Promise<string> {
  // Posters can be added before the batch is named; save a placeholder until then.
  const name = importNameValid.value
    ? importNameTrimmed.value
    : BULK_IMPORT_UNTITLED_NAME;

  if (jobId.value) {
    try {
      const job = await updateBulkPosterSubmissionJob(jobId.value, { name });

      return job.id;
    } catch (error) {
      if (fetchErrorStatusCode(error) !== 404) {
        throw error;
      }
      jobId.value = null;
    }
  }

  const job = await createBulkPosterSubmissionJob({ name });
  jobId.value = job.id;

  return job.id;
}

/**
 * The job row is created on the first upload. Uploads don't wait for a batch
 * name: without one it is saved as untitled, and the name field asks for one
 * (it is required before continuing). Returns false when the job can't be saved.
 */
async function ensureJobForUploads(): Promise<boolean> {
  if (jobId.value) return true;

  if (!importNameValid.value) {
    void validateStepForm(batchNameFormRef.value, false);
  }

  batchNameSaving.value = true;
  let savedJobId: string;
  try {
    savedJobId = await persistSetupJob();
  } catch (error) {
    toast.add({
      title: "Could not save batch",
      description:
        fetchErrorDescription(error) ??
        "We could not save this batch. Please try again.",
      color: "error",
    });

    return false;
  } finally {
    batchNameSaving.value = false;
  }

  // Tell the page first, so adding ?jobId does not remount this wizard.
  emit("job-created", savedJobId);
  const path = shareNewBulkPath({ jobId: savedJobId });
  if (typeof path !== "string" && route.query.jobId !== savedJobId) {
    await router.replace(path);
  }

  return true;
}

async function refreshSubmissionRows() {
  submissionLoading.value = true;

  try {
    let license = uniformLicense.value.trim();

    if (!license && jobId.value) {
      const job = await getBulkPosterSubmissionJob(jobId.value);
      const summary = job.submissionSummary as
        | BulkImportSubmissionSummary
        | null
        | undefined;
      license = summary?.uniformLicense?.trim() ?? "";
    }

    if (license && stagedPosterFileNames.value.length > 0) {
      submissionRows.value = buildSubmissionRowsFromSeparateUpload({
        spreadsheetRows: buildSpreadsheetRowsForUniformLicense(
          stagedPosterFileNames.value,
          license,
        ),
        posterFileNames: stagedPosterFileNames.value,
      });

      return;
    }

    submissionRows.value = [];
  } finally {
    submissionLoading.value = false;
  }
}

function findStagedPosterByFileName(fileName: string) {
  return stagedPosters.value.find(
    (poster) =>
      poster.fileName.localeCompare(fileName, undefined, {
        sensitivity: "base",
      }) === 0,
  );
}

const duplicateReplaceModalOpen = ref(false);
const duplicateReplaceNames = ref<string[]>([]);
let duplicateReplaceResolve:
  | ((choice: "replace" | "skip" | "cancel") => void)
  | null = null;

function resolveDuplicateReplace(choice: "replace" | "skip" | "cancel") {
  if (!duplicateReplaceResolve) return;

  const resolve = duplicateReplaceResolve;
  duplicateReplaceResolve = null;
  duplicateReplaceModalOpen.value = false;
  resolve(choice);
}

function askDuplicateReplace(fileNames: string[]) {
  return new Promise<"replace" | "skip" | "cancel">((resolve) => {
    duplicateReplaceResolve = resolve;
    duplicateReplaceNames.value = fileNames;
    void nextTick(() => {
      duplicateReplaceModalOpen.value = true;
    });
  });
}

async function uploadPosterFileImmediately(file: File) {
  if (!jobId.value) {
    posterRowStatus.value[file.name] = {
      status: "error",
      error:
        "The batch is no longer available. Reload the page before retrying.",
      file,
    };

    return;
  }

  const rejection = validatePosterUploadFile(file);
  if (rejection) {
    posterRowStatus.value[file.name] = {
      status: "error",
      error: rejection,
      file,
    };

    return;
  }

  posterRowStatus.value = {
    ...posterRowStatus.value,
    [file.name]: { status: "uploading" },
  };
  activePosterUploads.value += 1;

  try {
    const response = await uploadBulkPosterSubmissionFile(jobId.value, file, {
      onUploadProgress: (percent) => {
        posterUploadPercents.value = {
          ...posterUploadPercents.value,
          [file.name]: percent,
        };
        if (percent === 100)
          posterRowStatus.value[file.name] = { status: "saving", file };
      },
    });
    // Responses can arrive out of order, so only merge in this file's entry.
    const uploaded = response.job.stagedPosters?.find(
      (poster) => poster.filePath === response.filePath,
    );
    stagedPosters.value = uploaded
      ? [
          ...stagedPosters.value.filter(
            (poster) => poster.fileName !== uploaded.fileName,
          ),
          uploaded,
        ].sort((a, b) => compareFileNames(a.fileName, b.fileName))
      : (response.job.stagedPosters ?? stagedPosters.value);
    if (batchImportFinished.value) {
      applyBatchStateFromJob(response.job);
      await refreshSubmissionRows();
    }
    posterUploadSuccessfulNames.value.add(file.name);
    clearPosterRowStatus(file.name);
    void persistWizardStep("upload");
  } catch (error) {
    posterRowStatus.value = {
      ...posterRowStatus.value,
      [file.name]: {
        status: "error",
        file,
        error:
          fetchErrorDescription(error) ??
          (fetchErrorStatusCode(error) === 413
            ? `File is too large. Maximum size is ${MAX_POSTER_FILE_SIZE_LABEL}.`
            : "Upload failed"),
      },
    };
  } finally {
    const { [file.name]: _done, ...stillUploading } =
      posterUploadPercents.value;
    posterUploadPercents.value = stillUploading;
    activePosterUploads.value = Math.max(0, activePosterUploads.value - 1);
  }
}

function removeStagedPosterByPath(filePath: string) {
  const poster = stagedPosters.value.find(
    (entry) => entry.filePath === filePath,
  );
  if (poster) void removeStagedPoster(poster);
}

async function removeAllStagedPosters() {
  if (
    !jobId.value ||
    deleteAllPostersLoading.value ||
    posterUploadRunning.value
  ) {
    return;
  }

  deleteAllPostersLoading.value = true;
  // Optimistic. If it fails, reload from storage since some files may be gone.
  const previousRowStatus = posterRowStatus.value;
  stagedPosters.value = [];
  posterRowStatus.value = {};
  deleteAllPostersModalOpen.value = false;

  try {
    const { job } = await deleteAllBulkStagedPosters(jobId.value);
    stagedPosters.value = job.stagedPosters ?? [];
    resetPosterUploadProgress();
    applyBatchStateFromJob(job);
    toast.add({
      title: "All posters removed",
      description: "Every poster file was deleted from this batch.",
      color: "success",
    });
  } catch (error) {
    posterRowStatus.value = previousRowStatus;
    await refreshStagedPostersFromStorage();
    toast.add({
      title: "Could not remove all posters",
      description:
        fetchErrorDescription(error) ??
        "Some files may still be in storage. Try again or remove them one by one.",
      color: "error",
    });
  } finally {
    deleteAllPostersLoading.value = false;
  }
}

function sortStagedPosters(posters: BulkImportStagedPoster[]) {
  return [...posters].sort((a, b) => compareFileNames(a.fileName, b.fileName));
}

function setStagedPosterDeleting(filePath: string, deleting: boolean) {
  const next = new Set(stagedPosterDeletingPaths.value);
  if (deleting) next.add(filePath);
  else next.delete(filePath);
  stagedPosterDeletingPaths.value = next;
}

/** Optimistic delete: remove from the list now, put it back if the request fails. */
async function removeStagedPoster(poster: BulkImportStagedPoster) {
  if (!jobId.value || stagedPosterDeletingPaths.value.has(poster.filePath)) {
    return;
  }

  setStagedPosterDeleting(poster.filePath, true);
  stagedPosters.value = stagedPosters.value.filter(
    (entry) => entry.filePath !== poster.filePath,
  );
  clearPosterRowStatus(poster.fileName);

  try {
    const { job } = await deleteBulkStagedPoster(jobId.value, poster.filePath);
    forgetPosterUploadProgress(poster.fileName);
    // Don't take job.stagedPosters here, other deletes may still be in flight.
    applyBatchStateFromJob(job);
  } catch (error) {
    if (
      !stagedPosters.value.some((entry) => entry.filePath === poster.filePath)
    ) {
      stagedPosters.value = sortStagedPosters([...stagedPosters.value, poster]);
    }
    toast.add({
      title: "Could not remove poster",
      description:
        fetchErrorDescription(error) ??
        `${poster.fileName} could not be deleted from storage. Try again.`,
      color: "error",
    });
  } finally {
    setStagedPosterDeleting(poster.filePath, false);
  }
}

const BULK_BATCH_EXTRACTION_POLL_MS = 10_000;
let batchExtractionPollTimer: ReturnType<typeof setTimeout> | undefined;

type BulkExtractionJobStatusResponse = {
  status: string;
  completed: boolean;
  error: string | null;
  imageUrl?: string | null;
};

const batchProgress = computed(() => {
  if (batchItems.value.length === 0) return 0;
  const completed = batchItems.value.filter(
    (item) => item.status === "completed",
  ).length;

  return Math.round((completed / batchItems.value.length) * 100);
});

/** Extraction fills 90%, the worksheet ORCID iD lookup the rest. */
const overallProgress = computed(() => {
  const lookup = orcidLookup.value;
  if (lookup) return 90 + Math.round((lookup.done / (lookup.total || 1)) * 10);

  return orcidLookupDone.value ? 100 : Math.round(batchProgress.value * 0.9);
});

const overallProgressLabel = computed(() => {
  const lookup = orcidLookup.value;
  if (lookup) {
    return `Looking up ORCID iDs for the authors in the spreadsheet you uploaded (${lookup.done} of ${lookup.total})`;
  }

  return orcidLookupDone.value
    ? "Extraction complete"
    : "Extracting information from your posters";
});

const batchCompletedCount = computed(
  () => batchItems.value.filter((item) => item.status === "completed").length,
);

const batchFailedCount = computed(
  () => batchItems.value.filter((item) => item.status === "failed").length,
);

// The worker extracts a batch in upload order, so list it that way (top first).
// Already in processing order: submit queues each batch's posters in this
// order (see bulkImportSubmit), so no re-sort here.
const batchInProgressItems = computed(() =>
  batchItems.value.filter((item) => item.status !== "failed"),
);

const batchFailedItems = computed(() =>
  batchItems.value.filter((item) => item.status === "failed"),
);

const batchStillExtractingCount = computed(
  () =>
    batchItems.value.filter(
      (item) => item.status !== "completed" && item.status !== "failed",
    ).length,
);

const batchExtractionsInProgress = computed(
  () => batchStillExtractingCount.value > 0,
);

function batchStatusFromExtractionJob(
  job: BulkExtractionJobStatusResponse,
): BulkImportBatchItemStatus {
  if (job.status === "failed") {
    return job.error === BULK_EXTRACTION_STOPPED_ERROR ? "stopped" : "failed";
  }
  if (job.completed && job.status === "completed") return "completed";
  if (job.status === "pending-extraction") return "waitingInQueue";
  if (job.status === "pending-thumbnail") return "extracting";
  if (job.status === "processing") return "extracting";

  return "waitingInQueue";
}

const batchRetryingJobIds = ref<Set<string>>(new Set());

function isBatchExtractionRetrying(item: BulkImportBatchItem) {
  return (
    item.extractionJobId != null &&
    batchRetryingJobIds.value.has(item.extractionJobId)
  );
}

const batchRetryingAnyFailed = computed(() =>
  batchFailedItems.value.some((item) => isBatchExtractionRetrying(item)),
);

async function retryBatchExtraction(item: BulkImportBatchItem) {
  const extractionJobId = item.extractionJobId;
  if (!extractionJobId || item.status !== "failed") return;

  const retrying = new Set(batchRetryingJobIds.value);
  retrying.add(extractionJobId);
  batchRetryingJobIds.value = retrying;

  try {
    await $fetch(`/api/poster/job/${extractionJobId}/retry`, {
      method: "POST",
    });
    const row = batchItems.value.find((entry) => entry.id === item.id);
    if (row) {
      row.status = "waitingInQueue";
      row.error = undefined;
    }
    scheduleBatchExtractionPolling();
  } catch (error) {
    toast.add({
      title: "Could not retry extraction",
      description:
        fetchErrorDescription(error) ?? "Extraction could not be restarted.",
      color: "error",
    });
  } finally {
    const next = new Set(batchRetryingJobIds.value);
    next.delete(extractionJobId);
    batchRetryingJobIds.value = next;
  }
}

async function retryAllFailedBatchExtractions() {
  const failed = batchItems.value.filter(
    (item) => item.status === "failed" && item.extractionJobId,
  );
  await Promise.all(failed.map((item) => retryBatchExtraction(item)));
}

/** Posters still waiting for the worker; only these can be stopped. */
const batchQueuedCount = computed(
  () =>
    batchItems.value.filter((item) => item.status === "waitingInQueue").length,
);

/** Stopped posters still count as unfinished, so Continue waits for a resume. */
const batchStoppedCount = computed(
  () => batchItems.value.filter((item) => item.status === "stopped").length,
);

const stopExtractionLoading = ref(false);

async function pauseBatchExtraction() {
  if (!jobId.value) return;
  stopExtractionLoading.value = true;
  try {
    const { stoppedCount } = await stopBulkExtractions(jobId.value);
    await refreshBatchExtractionStatuses();
    scheduleBatchExtractionPolling();
    toast.add({
      title: "Extraction paused",
      description:
        stoppedCount === 0
          ? "No posters were waiting to be extracted."
          : "Posters already being extracted will finish first.",
      color: "success",
    });
  } catch (error) {
    toast.add({
      title: "Could not pause extraction",
      description:
        fetchErrorDescription(error) ?? "Please try again in a moment.",
      color: "error",
    });
  } finally {
    stopExtractionLoading.value = false;
  }
}

const resumeExtractionLoading = ref(false);

async function resumeBatchExtraction() {
  if (!jobId.value) return;
  resumeExtractionLoading.value = true;
  try {
    await resumeBulkExtractions(jobId.value);
    for (const row of batchItems.value) {
      if (row.status === "stopped") {
        row.status = "waitingInQueue";
        row.error = undefined;
      }
    }
    scheduleBatchExtractionPolling();
  } catch (error) {
    toast.add({
      title: "Could not resume extraction",
      description:
        fetchErrorDescription(error) ?? "Please try again in a moment.",
      color: "error",
    });
  } finally {
    resumeExtractionLoading.value = false;
  }
}

function stopBatchExtractionPolling() {
  if (batchExtractionPollTimer) {
    clearTimeout(batchExtractionPollTimer);
    batchExtractionPollTimer = undefined;
  }
}

function onMetadataWorkbookImported() {
  metadataRefreshKey.value += 1;
}

/** A poster was removed from the review grid: the batch no longer has it. */
function onMetadataPosterRemoved(job: BulkPosterSubmissionJob) {
  stagedPosters.value = sortStagedPosters(job.stagedPosters ?? []);
  applyBatchStateFromJob(job);
  metadataRefreshKey.value += 1;
}

function batchExtractionPollPending() {
  return batchItems.value.some(
    (item) =>
      item.status !== "completed" &&
      item.status !== "failed" &&
      item.status !== "stopped",
  );
}

async function refreshBatchExtractionStatuses() {
  if (!jobId.value) return;
  if (!batchItems.value.some((item) => item.extractionJobId)) return;

  let statusByJobId: Map<string, BulkExtractionJobStatusResponse>;
  try {
    const { jobs } = await getBulkImportExtractionStatus(jobId.value);
    statusByJobId = new Map(jobs.map((job) => [job.jobId, job]));
  } catch {
    // Keep last known statuses if this poll fails; the next poll retries.
    batchExtractionStatusesFetched.value = true;

    return;
  }

  const newlyCompletedPosterIds: number[] = [];
  const thumbnailPosterIds: number[] = [];

  for (const row of batchItems.value) {
    if (!row.extractionJobId) continue;
    const response = statusByJobId.get(row.extractionJobId);
    if (!response) continue;

    const wasTerminal = row.status === "completed" || row.status === "failed";
    const nextStatus = batchStatusFromExtractionJob(response);
    const nextError = response.error?.trim() ? response.error : undefined;
    if (row.status !== nextStatus) row.status = nextStatus;
    if (row.error !== nextError) row.error = nextError;
    if (!wasTerminal && row.status === "completed" && row.posterId != null) {
      newlyCompletedPosterIds.push(row.posterId);
      if (!response.imageUrl?.trim()) thumbnailPosterIds.push(row.posterId);
    }
  }
  batchExtractionStatusesFetched.value = true;

  await Promise.all(
    thumbnailPosterIds.map(async (posterId) => {
      try {
        await $fetch(`/api/poster/${posterId}/thumbnail`, { method: "POST" });
      } catch {
        // Preview step can retry; path copy + worker wake happen in POST.
      }
    }),
  );

  // Extraction overwrites license and conference, so restore them once the
  // whole batch is done instead of once per poster.
  if (newlyCompletedPosterIds.length > 0 && !batchExtractionPollPending()) {
    await applyBatchLicenseAndConferenceToPosters();
  }
}

/** A license or conference edit was saved but not yet copied to the posters. */
const batchMetadataApplyPending = ref(false);

/** Copies the batch license and conference onto every poster in the batch. */
async function applyBatchLicenseAndConferenceToPosters(): Promise<boolean> {
  if (!jobId.value || !batchImportFinished.value) return true;
  try {
    await applyBulkSubmissionMetadataToPosters(jobId.value);
    batchMetadataApplyPending.value = false;
    // Poster previews show these fields, so reload them.
    metadataRefreshKey.value += 1;

    return true;
  } catch {
    // Summary may be incomplete if user has not finished the conference step.
    batchMetadataApplyPending.value = true;

    return false;
  }
}

/** After a license or conference edit; the change is saved either way. */
async function reapplyBatchMetadataAfterEdit() {
  if (await applyBatchLicenseAndConferenceToPosters()) return;
  toast.add({
    title: "Posters not updated yet",
    description:
      "Your change was saved but could not be copied to the posters yet. It will be retried the next time you save this step.",
    color: "warning",
  });
}

function scheduleBatchExtractionPolling() {
  stopBatchExtractionPolling();
  if (
    (currentStep.value !== "submit" &&
      currentStep.value !== "review" &&
      currentStep.value !== "preview" &&
      currentStep.value !== "publish") ||
    !batchImportFinished.value ||
    !batchExtractionPollPending()
  ) {
    return;
  }

  batchExtractionPollTimer = setTimeout(async () => {
    await refreshBatchExtractionStatuses();
    scheduleBatchExtractionPolling();
  }, BULK_BATCH_EXTRACTION_POLL_MS);
}

async function syncSubmitStepBatchProgress() {
  if (!batchImportFinished.value || batchItems.value.length === 0) return;
  await loadBatchExtractionStatusesFromItems();
}

const batchProgressColumns: ColumnDef<BulkImportBatchItem>[] = [
  { id: "batchProgressRow", header: "Poster file", enableSorting: false },
];

const batchFailedColumns: ColumnDef<BulkImportBatchItem>[] = [
  { accessorKey: "fileName", header: "Poster file" },
  { id: "batchError", header: "Error", enableSorting: false },
  { id: "batchFailedActions", header: "", enableSorting: false },
];

const submitStepIntro = computed(() => {
  if (batchImportRunning.value) {
    return "Starting extraction…";
  }
  if (!batchImportFinished.value) {
    if (!canProceedFromReview.value) {
      return reviewBlockedMessage.value;
    }
    if (submissionLoading.value) {
      return "Preparing your batch…";
    }

    return "AI fills in each poster's details. You'll check them before anything is published.";
  }
  if (hasUnsubmittedStagedPosters.value) {
    return "AI fills in the details for the new poster files. You'll check them before anything is published.";
  }
  if (batchStoppedCount.value > 0) {
    return "Extraction is paused. Choose Resume extraction to continue.";
  }
  if (batchExtractionsInProgress.value) {
    return "Extracting details. You can leave and come back later.";
  }
  if (batchFailedCount.value > 0) {
    return "Retry the failed posters, or continue without them. Posters that still fail will be removed from the batch.";
  }
  if (orcidLookup.value) {
    return "Looking up ORCID iDs for the authors in the spreadsheet you uploaded…";
  }

  return "Extraction is complete. You can continue to the next step.";
});

const submitStepContinueLabel = computed(() => "Save and continue");

/** Staged posters are waiting for the user to confirm and start extraction. */
const submitStepAwaitingStart = computed(
  () =>
    currentStep.value === "submit" &&
    !batchImportRunning.value &&
    !submissionLoading.value &&
    hasUnsubmittedStagedPosters.value,
);

async function startExtractionAfterConfirm() {
  if (!extractionAccuracyConfirmed.value) return;
  await startImport();
}

function batchStatusLabel(status: BulkImportBatchItemStatus) {
  switch (status) {
    case "queued":
      return "Queued for extraction";
    case "uploading":
      return "Uploading";
    case "waitingInQueue":
      return "Waiting in job queue";
    case "extracting":
      return "Extracting metadata";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "stopped":
      return "Paused";
  }
}

function batchStatusColor(
  status: BulkImportBatchItemStatus,
): "success" | "warning" | "error" | "info" | "neutral" {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "error";
    case "extracting":
    case "uploading":
      return "info";
    case "waitingInQueue":
    case "queued":
    case "stopped":
      return "neutral";
    default:
      return "neutral";
  }
}

/** Waiting states use a quiet gray; active and finished states stay solid. */
function batchStatusVariant(
  status: BulkImportBatchItemStatus,
): "solid" | "soft" {
  return status === "waitingInQueue" ||
    status === "queued" ||
    status === "stopped"
    ? "soft"
    : "solid";
}

function batchStatusIcon(
  status: BulkImportBatchItemStatus,
): string | undefined {
  switch (status) {
    case "waitingInQueue":
      return "i-lucide-clock";
    case "stopped":
      return "i-lucide-pause";
    case "uploading":
    case "extracting":
      return "i-lucide-loader-circle";
    default:
      return undefined;
  }
}

function isStagedPosterAlreadySubmitted(
  staged: BulkImportStagedPoster,
  created: BulkImportSubmissionSummary["createdPosters"],
) {
  if (!created?.length) return false;
  if (created.some((entry) => entry.filePath === staged.filePath)) return true;

  return created.some(
    (entry) => !entry.filePath && entry.fileName === staged.fileName,
  );
}

function rebuildBatchItemsFromJobAndStaged(
  summary: BulkImportSubmissionSummary | null,
) {
  const created = summary?.createdPosters ?? [];
  const previousByKey = new Map<string, BulkImportBatchItem>();
  for (const item of batchItems.value) {
    if (item.posterId != null) {
      previousByKey.set(`poster:${item.posterId}`, item);
    }
    if (item.filePath) {
      previousByKey.set(`path:${item.filePath}`, item);
    }
  }

  const items: BulkImportBatchItem[] = created.map((poster) => {
    const prev =
      previousByKey.get(`poster:${poster.posterId}`) ??
      (poster.filePath
        ? previousByKey.get(`path:${poster.filePath}`)
        : undefined);
    const sameJob =
      prev?.extractionJobId != null &&
      prev.extractionJobId === poster.extractionJobId;

    return {
      id: `bulk-poster-${poster.posterId}`,
      fileName: poster.fileName,
      filePath: poster.filePath,
      posterId: poster.posterId,
      extractionJobId: poster.extractionJobId,
      status: sameJob && prev ? prev.status : ("waitingInQueue" as const),
      error: sameJob && prev ? prev.error : undefined,
    };
  });

  for (const staged of stagedPosters.value) {
    if (isStagedPosterAlreadySubmitted(staged, created)) continue;
    items.push({
      id: `bulk-pending-${staged.filePath}`,
      fileName: staged.fileName,
      filePath: staged.filePath,
      status: "queued",
    });
  }

  batchItems.value = items;
}

const hasUnsubmittedStagedPosters = computed(() =>
  stagedPosters.value.some(
    (staged) =>
      !batchItems.value.some(
        (item) =>
          item.posterId != null &&
          (item.filePath === staged.filePath ||
            (!item.filePath && item.fileName === staged.fileName)),
      ),
  ),
);

async function enterSubmitStep() {
  extractionAccuracyConfirmed.value = false;
  await refreshStagedPostersFromStorage();
  await onEnterSubmitStep();

  // The organizer confirmed before the first extraction, so posters added
  // later start extracting on arrival without asking again.
  if (batchImportFinished.value) {
    extractionAccuracyConfirmed.value = true;
    if (hasUnsubmittedStagedPosters.value && !batchImportRunning.value) {
      void startImport();
    }
  }
}

async function onEnterSubmitStep() {
  let job: BulkPosterSubmissionJob | null = null;

  if (jobId.value) {
    try {
      job = await getBulkPosterSubmissionJob(jobId.value);
    } catch {
      // Keep current batch items if refresh fails.
    }
  }

  if (job) {
    if (shouldHydrateExtractionStatuses(job)) {
      batchExtractionStatusesLoading.value = true;
    }
    applyBatchStateFromJob(job);
  }

  await refreshSubmissionRows();

  if (batchImportRunning.value) {
    batchExtractionStatusesLoading.value = false;

    return;
  }

  if (batchImportFinished.value) {
    await loadBatchExtractionStatusesFromItems();
  } else if (!batchImportRunning.value) {
    batchExtractionStatusesLoading.value = false;
  }
}

function applyBatchStateFromJob(job: BulkPosterSubmissionJob) {
  const summary = job.submissionSummary as BulkImportSubmissionSummary | null;
  batchImportFinished.value =
    job.status === "processing" ||
    job.status === "completed" ||
    job.status === "failed";

  rebuildBatchItemsFromJobAndStaged(summary);
}

// ---------------------------------------------------------------------------
// Step save handlers: validate and save a step before the wizard leaves it
// forward. Return false to stay on the step.
// ---------------------------------------------------------------------------

async function saveUploadStep(): Promise<boolean> {
  if (posterUploadRunning.value || batchNameSaving.value) return false;

  if (
    !(await validateStepForm(batchNameFormRef.value, importNameValid.value))
  ) {
    return false;
  }

  if (posterStorageListLoading.value) {
    toast.add({
      title: "Loading posters",
      description: "Wait until this batch's poster files have loaded.",
      color: "neutral",
    });

    return false;
  }

  if (stagedPosters.value.length === 0) {
    toast.add({
      title: "Add poster files",
      description: "Drop or select at least one poster file before continuing.",
      color: "warning",
    });

    return false;
  }

  // Poster worksheets are optional; a worksheet that was added must be ready.
  const worksheetProblem = posterSheetRef.value?.validate() ?? null;
  if (worksheetProblem) {
    toast.add({
      title: "Conference spreadsheets",
      description: worksheetProblem,
      color: "warning",
    });

    return false;
  }

  // Save a renamed batch.
  try {
    await persistSetupJob();
  } catch (error) {
    toast.add({
      title: "Could not save batch name",
      description: fetchErrorDescription(error) ?? "Please try again.",
      color: "error",
    });

    return false;
  }

  return true;
}

async function saveConferenceStep(): Promise<boolean> {
  const valid = await validateStepForm(
    conferenceFormRef.value,
    conferenceFormSchema.safeParse(conferenceForm).success,
  );
  if (!valid) {
    if (bulkImportConferenceYearMismatch(conferenceForm)) {
      toast.add({
        title: "Conference dates don't match the year",
        description: `The start date must be in ${conferenceForm.conferenceYear}.`,
        color: "warning",
      });
    }

    return false;
  }

  const conference = bulkImportConferenceFromForm(conferenceForm);
  if (!conference || !jobId.value) return true;

  let previous: BulkImportSubmissionSummary | undefined;
  try {
    previous = await mergeJobSubmissionSummary({ conference });
  } catch (error) {
    toast.add({
      title: "Could not save conference information",
      description:
        fetchErrorDescription(error) ?? "Try again before continuing.",
      color: "error",
    });

    return false;
  }

  // Posters already extracted pick up the changed conference.
  if (
    batchMetadataApplyPending.value ||
    JSON.stringify(previous?.conference) !== JSON.stringify(conference)
  ) {
    await reapplyBatchMetadataAfterEdit();
  }

  return true;
}

async function saveLicenseStep(): Promise<boolean> {
  if (
    !(await validateStepForm(licenseFormRef.value, licenseStepComplete.value))
  ) {
    return false;
  }

  const license = uniformLicense.value.trim();
  if (!license || !jobId.value) return true;

  let previous: BulkImportSubmissionSummary | undefined;
  try {
    previous = await mergeJobSubmissionSummary({ uniformLicense: license });
  } catch (error) {
    toast.add({
      title: "Could not save license",
      description:
        fetchErrorDescription(error) ?? "Try again before continuing.",
      color: "error",
    });

    return false;
  }

  // Posters already extracted pick up the changed license.
  if (
    batchMetadataApplyPending.value ||
    previous?.uniformLicense?.trim() !== license
  ) {
    await reapplyBatchMetadataAfterEdit();
  }

  return true;
}

const orcidLookup = ref<{ done: number; total: number } | null>(null);
const orcidLookupDone = ref(false);
let orcidLookupRunning = false;
/** Authors still not looked up when the last lookup ended (failed batches). */
const orcidsLeftAfterLookup = new Map<string, number>();
let leftImport = false;
onBeforeUnmount(() => (leftImport = true));

/** The last part of extraction; leaving stops it and the next visit resumes. */
async function runWorksheetOrcidLookup() {
  const id = jobId.value;
  if (!id || orcidLookupRunning) return;
  // The copy cached in this browser can be missing or old (another browser,
  // a worksheet added since), so Continue waits until the server's copy has
  // been checked and every author left has been looked up.
  orcidLookupDone.value = false;
  orcidLookupRunning = true;
  const keepGoing = () => !leftImport && jobId.value === id;
  const { found, failed } = await lookupWorksheetOrcids(
    id,
    (done, total) => {
      orcidLookup.value = { done, total };
    },
    keepGoing,
  );
  orcidLookup.value = null;
  orcidLookupRunning = false;
  if (!keepGoing()) return;
  orcidsLeftAfterLookup.set(id, worksheetOrcidsLeft(id));
  orcidLookupDone.value = true;
  if (found) {
    toast.add({
      title: "ORCID iDs found",
      description: `Filled ${found} ORCID iD${found === 1 ? "" : "s"} for the authors in the spreadsheet you uploaded.`,
      color: "info",
    });
  }
  if (failed) {
    toast.add({
      title: "Some ORCID iD lookups didn't finish",
      description: `We couldn't look up ${failed} author${failed === 1 ? "" : "s"} from the spreadsheet you uploaded. Use Find ORCID on a cell, or open Extract details again to retry.`,
      color: "warning",
    });
  }
}

watch(
  () =>
    batchImportFinished.value &&
    batchExtractionStatusesFetched.value &&
    !batchExtractionsInProgress.value &&
    currentStep.value === "submit",
  (ready) => {
    if (ready) void runWorksheetOrcidLookup();
  },
  { immediate: true },
);

/**
 * Leaving extraction: start it if anything is still unsubmitted, and ask
 * before dropping posters that failed (the confirm modal continues on).
 */
function saveSubmitStep(): boolean {
  if (hasUnsubmittedStagedPosters.value || !batchImportFinished.value) {
    if (extractionAccuracyConfirmed.value) {
      void startImport();
    } else {
      toast.add({
        title: "Confirm before extracting",
        description:
          "Check the box confirming you will review the extracted data, then start extraction.",
        color: "warning",
      });
    }

    return false;
  }
  if (batchExtractionsInProgress.value) return false;
  if (jobId.value && batchFailedCount.value > 0) {
    discardFailedConfirmOpen.value = true;

    return false;
  }

  return true;
}

const continueToReviewSaving = ref(false);

/** Confirmed in the modal: drop failed posters, then continue. */
async function discardFailedAndContinue() {
  if (!jobId.value || continueToReviewSaving.value) return;

  continueToReviewSaving.value = true;
  try {
    const result = await discardFailedBulkExtractions(jobId.value);
    stagedPosters.value = result.job.stagedPosters ?? [];
    applyBatchStateFromJob(result.job);
    discardFailedConfirmOpen.value = false;
    if (result.removedCount > 0) {
      toast.add({
        title: "Removed failed posters",
        description:
          result.removedCount === 1
            ? `${result.removedFileNames[0] ?? "One poster"} was removed from this batch.`
            : `${result.removedCount} posters that failed extraction were removed from this batch.`,
        color: "neutral",
      });
    }
  } catch (error) {
    toast.add({
      title: "Could not remove failed posters",
      description:
        fetchErrorDescription(error) ??
        "Try again or retry failed extractions before continuing.",
      color: "error",
    });

    return;
  } finally {
    continueToReviewSaving.value = false;
  }

  await continueStep();
}

const metadataGridStepRef = ref<{
  saveIfDirty: () => Promise<boolean>;
  prepareStepTransition: () => Promise<boolean>;
  dirty: boolean;
  saving: boolean;
} | null>(null);
const metadataReviewRef = ref<{
  previewValidationLines: () => string[];
  previewValidationGroups: () => PreviewValidationGroup[];
} | null>(null);
const previewValidationModalOpen = ref(false);

/** Invalid posters grouped with all their issues (same layout as the grid modal). */
const previewValidationGroups = computed(
  () => metadataReviewRef.value?.previewValidationGroups() ?? [],
);

/** Toast when no poster has finished extraction; true when some have. */
function requireCompletedExtractions(): boolean {
  if (batchHasCompletedExtractions.value) return true;

  toast.add({
    title: "No extracted posters",
    description:
      "No posters in this batch have finished extraction. Go back to the Extract details step.",
    color: "warning",
  });

  return false;
}

async function saveReviewStep(): Promise<boolean> {
  if (!requireCompletedExtractions()) return false;

  return (await metadataGridStepRef.value?.prepareStepTransition()) ?? true;
}

function savePreviewStep(): boolean {
  if (!requireCompletedExtractions()) return false;

  if (bulkMetadataValidation.value.pending) {
    toast.add({
      title: "Checking metadata",
      description: "Wait until every poster has finished loading.",
      color: "neutral",
    });

    return false;
  }

  if (!bulkMetadataValidation.value.allValid) {
    previewValidationModalOpen.value = true;

    return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Step guards: stop a step opening (via Continue, Back or the stepper) when
// it would show stale or incomplete data.
// ---------------------------------------------------------------------------

/** Steps after extraction need every staged poster extracted first. */
/**
 * Worksheet ORCID iDs are looked up at the end of extraction. A worksheet
 * added or changed after that (back on Posters) still needs it, so Review
 * Posters sends the organizer through extraction first.
 */
function requireWorksheetOrcidLookup(): BulkImportStepBlock | null {
  const id = jobId.value;
  if (!id) return null;
  // Authors whose lookup failed do not hold the step back (Find ORCID still
  // works); only a lookup running or authors added since the last one do.
  const left = worksheetOrcidsLeft(id);
  if (!orcidLookupRunning && left <= (orcidsLeftAfterLookup.get(id) ?? 0)) {
    return null;
  }

  return {
    title: "ORCID iDs still to look up",
    description:
      "Some authors from the spreadsheet you uploaded have not been looked up yet. This finishes on the Extract details step.",
    openInstead: "submit",
  };
}

function requireExtractedPosters(): BulkImportStepBlock | null {
  if (!hasUnsubmittedStagedPosters.value) return null;

  return {
    title: "Extract new posters first",
    description:
      "You added poster files after the last extraction run. Open the Extract details step to process them.",
    openInstead: "submit",
  };
}

// Order comes from BULK_IMPORT_WIZARD_STEPS; nothing here names a neighbour.
defineStepHandlers({
  upload: {
    isComplete: () => setupSaved.value && uploadStepComplete.value,
    open: async () => {
      stopBatchExtractionPolling();
      await refreshStagedPostersFromStorage();
    },
    save: saveUploadStep,
  },
  conference: {
    isComplete: () => conferenceStepComplete.value,
    open: stopBatchExtractionPolling,
    save: saveConferenceStep,
  },
  license: {
    isComplete: () => licenseStepComplete.value,
    open: stopBatchExtractionPolling,
    save: saveLicenseStep,
  },
  submit: {
    isComplete: () => canProceedFromReview.value,
    open: enterSubmitStep,
    save: saveSubmitStep,
  },
  review: {
    isComplete: () => batchImportFinished.value,
    guard: () =>
      requireExtractedPosters() ??
      requireWorksheetOrcidLookup() ??
      (batchImportFinished.value && batchExtractionsInProgress.value
        ? batchStoppedCount.value > 0
          ? {
              title: "Extraction is paused",
              description:
                "Resume extraction on the Extract details step first.",
            }
          : {
              title: "Extraction still in progress",
              description:
                "Wait until every poster has finished or failed extracting.",
            }
        : null),
    open: syncSubmitStepBatchProgress,
    save: saveReviewStep,
  },
  preview: {
    isComplete: () => batchHasCompletedExtractions.value,
    guard: requireExtractedPosters,
    open: async () => {
      metadataRefreshKey.value += 1;
      await syncSubmitStepBatchProgress();
    },
    save: savePreviewStep,
  },
  publish: {
    isComplete: () => canContinueFromPreviewStep.value,
    guard: () =>
      requireExtractedPosters() ??
      (canContinueFromPreviewStep.value
        ? null
        : {
            title: "Some posters need fixes",
            description:
              "Fix the required fields on the Final check step first.",
          }),
    open: syncSubmitStepBatchProgress,
  },
});

async function startImport() {
  if (batchImportRunning.value) return;
  if (batchImportFinished.value && !hasUnsubmittedStagedPosters.value) return;

  if (!hasUnsubmittedStagedPosters.value && stagedPosters.value.length === 0) {
    toast.add({
      title: "No posters yet",
      description: "Add at least one poster file first.",
      color: "warning",
    });

    return;
  }

  if (!hasUnsubmittedStagedPosters.value) {
    toast.add({
      title: "Nothing new to extract",
      description: "All posters are already extracted.",
      color: "info",
    });

    return;
  }

  if (!canProceedFromReview.value) {
    toast.add({
      title: "Can't start extraction",
      description: reviewBlockedMessage.value,
      color: "warning",
    });

    return;
  }

  if (batchItems.value.length === 0 && stagedPosters.value.length === 0) {
    toast.add({
      title: "No posters yet",
      description: "Add at least one poster file first.",
      color: "warning",
    });

    return;
  }

  if (!jobId.value) {
    toast.add({
      title: "Save your batch first",
      description: "Name the batch on the Upload step first.",
      color: "warning",
    });

    return;
  }

  batchImportRunning.value = true;

  try {
    const storageCheck = await syncBulkStagedPostersFromStorage(jobId.value);
    storageSyncWarning.value =
      storageCheck.storageWarning ??
      (storageCheck.syncedFromStorage
        ? null
        : bulkStorageWarning("unavailable"));
    if (!storageCheck.syncedFromStorage) {
      toast.add({
        title:
          storageSyncWarning.value?.title ??
          "We couldn't verify your uploaded files",
        description:
          storageSyncWarning.value?.message ??
          "Try again shortly, or contact us if this continues.",
        color: "warning",
      });

      return;
    }
    const jobAfterSync = await getBulkPosterSubmissionJob(jobId.value);
    stagedPosters.value = jobAfterSync.stagedPosters ?? [];
    rebuildBatchItemsFromJobAndStaged(
      jobAfterSync.submissionSummary as BulkImportSubmissionSummary | null,
    );

    if (!hasUnsubmittedStagedPosters.value) {
      toast.add({
        title: "Nothing new to extract",
        description: "All posters are already extracted.",
        color: "info",
      });

      return;
    }

    const result = await submitBulkPosterSubmissionJob(jobId.value);
    batchImportFinished.value = true;
    batchExtractionStatusesLoading.value = true;
    rebuildBatchItemsFromJobAndStaged(
      result.job.submissionSummary as BulkImportSubmissionSummary | null,
    );
    await loadBatchExtractionStatusesFromItems();
    const addedCount = result.posters.length;
    toast.add({
      title: addedCount > 0 ? "Extraction started" : "Nothing new to extract",
      description:
        addedCount > 0
          ? `Extracting ${addedCount} ${addedCount === 1 ? "poster" : "posters"}.`
          : "All posters are already extracted.",
      color: addedCount > 0 ? "success" : "info",
    });
  } catch (error) {
    batchItems.value = [];
    toast.add({
      title: "Could not start extraction",
      description:
        fetchErrorDescription(error) ??
        "Try again. If the problem persists, contact support.",
      color: "error",
    });
  } finally {
    batchImportRunning.value = false;
  }
}
</script>

<template>
  <UCard class="flex flex-col" :ui="{ header: 'overflow-visible' }">
    <template #header>
      <div class="flex flex-col gap-4 overflow-visible">
        <div class="flex items-center justify-between gap-3">
          <h2 class="min-w-0 truncate text-lg font-semibold">
            {{ headerTitle }}
          </h2>

          <UButton
            to="/dashboard"
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-arrow-left"
            label="Exit to dashboard"
            class="shrink-0"
          />
        </div>

        <ShareWorkflowProgress
          mobile-only
          :active="
            Math.max(
              0,
              wizardSteps.findIndex((step) => stepShownActive(step.id)),
            )
          "
          :labels="wizardSteps.map((step) => step.label)"
          :available="wizardSteps.map((step) => canGoToStep(step.id))"
          @select="
            (index) => {
              const step = wizardSteps[index];
              if (step) openStep(step.id);
            }
          "
        />

        <nav
          aria-label="Batch progress"
          class="relative hidden min-w-0 overflow-visible sm:block"
        >
          <ol
            ref="stepperScrollRef"
            class="flex [scrollbar-width:thin] flex-row items-stretch gap-2 overflow-x-auto overflow-y-visible overscroll-x-contain scroll-smooth px-0.5 py-1.5 pb-2"
          >
            <li
              v-for="(step, index) in wizardSteps"
              :key="step.id"
              :ref="(el) => setStepItemEl(el, index)"
              class="min-w-[10rem] flex-1"
            >
              <button
                type="button"
                class="hover:bg-muted/40 flex h-full w-full items-center gap-2 rounded-lg p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                :class="
                  stepShownActive(step.id)
                    ? 'bg-muted/30 ring-primary/30 ring-1 ring-inset'
                    : ''
                "
                :aria-current="stepShownActive(step.id) ? 'step' : undefined"
                :disabled="!canGoToStep(step.id)"
                @click="openStep(step.id)"
              >
                <span
                  class="flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                  :class="
                    stepShownActive(step.id)
                      ? 'bg-primary text-inverted'
                      : stepShownDone(step.id)
                        ? 'bg-success/15 text-success'
                        : 'bg-muted text-muted'
                  "
                >
                  <UIcon
                    v-if="stepShownDone(step.id) && !stepShownActive(step.id)"
                    name="i-lucide-check"
                    class="size-4"
                  />

                  <span v-else>{{ index + 1 }}</span>
                </span>

                <div class="min-w-0">
                  <p
                    class="text-sm leading-tight font-medium"
                    :class="
                      stepShownActive(step.id)
                        ? 'text-highlighted'
                        : 'text-muted'
                    "
                  >
                    {{ step.label }}
                  </p>
                </div>
              </button>
            </li>
          </ol>
        </nav>
      </div>
    </template>

    <div class="flex flex-col gap-8">
      <UAlert
        v-if="storageSyncWarning"
        color="warning"
        variant="subtle"
        icon="i-lucide-cloud-alert"
        :title="storageSyncWarning.title"
        :description="storageSyncWarning.message"
        :actions="storageSyncActions"
      />

      <div
        v-if="wizardResumePending"
        class="flex items-center justify-center py-16"
        aria-live="polite"
        aria-busy="true"
        aria-label="Loading"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="text-primary size-10 animate-spin"
        />
      </div>

      <template v-else-if="currentStep === 'upload'">
        <div class="space-y-4">
          <UAlert
            v-if="releaseResetNotice"
            color="info"
            variant="subtle"
            icon="i-lucide-sparkles"
            title="Posters.science has been updated"
            description="We've brought you back to the first step to see what's new. Your progress is saved."
            close
            @update:open="releaseResetNotice = false"
          />

          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Upload
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <UForm
            ref="batchNameFormRef"
            :schema="batchNameFormSchema"
            :state="batchNameFormState"
            @submit.prevent
          >
            <UFormField
              label="Batch name"
              name="importName"
              description="Shown on your dashboard so you can come back later."
              required
              :hint="`${BULK_IMPORT_NAME_MIN_LENGTH}–${BULK_IMPORT_NAME_MAX_LENGTH} characters`"
            >
              <UInput
                v-model="batchNameFormState.importName"
                placeholder="e.g. Posters from the 2026 International Research Conference"
                :maxlength="BULK_IMPORT_NAME_MAX_LENGTH"
                autocomplete="off"
                class="w-full"
              />
            </UFormField>
          </UForm>

          <div class="grid gap-4 lg:grid-cols-2 lg:items-stretch">
            <UiFileUpload
              ref="posterFileUploadRef"
              variant="compact"
              hide-file-list
              multiple
              enable-directory-picker
              title="Drag and drop your posters here"
              :accept="posterUploadAccept"
              :validate-file="validatePosterUploadFile"
              :resolve-dropped-files="readBulkPosterUploadDataTransfer"
              :hint="POSTER_ONLY_HINT"
              class="lg:min-h-80"
              @on-change="onPosterFilesSelected"
              @on-reject="onPosterFilesRejected"
            />

            <div class="flex min-w-0 flex-col gap-3">
              <section
                v-if="failedPosterUploadRows.length > 0"
                aria-label="Failed uploads"
                class="border-error/40 bg-error/5 flex flex-col overflow-hidden rounded-xl border"
              >
                <header
                  class="border-error/30 flex items-center justify-between gap-2 border-b px-4 py-2.5"
                >
                  <h4
                    class="text-error flex items-center gap-1.5 text-sm font-semibold"
                  >
                    <UIcon name="i-lucide-circle-alert" class="size-4" />
                    Failed uploads ({{ failedPosterUploadRows.length }})
                  </h4>

                  <UButton
                    size="xs"
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-rotate-ccw"
                    label="Retry all"
                    :disabled="
                      !jobId || !failedPosterUploadRows.some((row) => row.file)
                    "
                    @click="retryFailedPosterUploads(failedPosterUploadRows)"
                  />
                </header>

                <UiScrollBox viewport-class="max-h-40">
                  <ul class="divide-error/20 divide-y">
                    <li
                      v-for="row in failedPosterUploadRows"
                      :key="row.fileName"
                      class="flex items-center gap-2 px-4 py-2"
                    >
                      <div class="min-w-0 flex-1">
                        <p class="truncate text-sm" :title="row.fileName">
                          {{ row.fileName }}
                        </p>

                        <p
                          class="text-muted truncate text-xs"
                          :title="row.error"
                        >
                          {{ row.error }}
                        </p>
                      </div>

                      <UButton
                        v-if="row.file"
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        icon="i-lucide-rotate-ccw"
                        :aria-label="`Retry ${row.fileName}`"
                        :disabled="!jobId"
                        @click="retryFailedPosterUploads([row])"
                      />

                      <UButton
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        icon="i-lucide-x"
                        :aria-label="`Remove ${row.fileName} from failed uploads`"
                        @click="dismissFailedPosterUpload(row.fileName)"
                      />
                    </li>
                  </ul>
                </UiScrollBox>
              </section>

              <section
                aria-label="Added posters"
                class="border-default flex flex-1 flex-col overflow-hidden rounded-xl border lg:min-h-80"
              >
                <header
                  class="border-default flex items-center justify-between gap-2 border-b px-4 py-3"
                >
                  <div class="flex min-w-0 items-center gap-2">
                    <h4 class="text-sm font-semibold">Posters</h4>

                    <UBadge
                      v-if="!posterStorageListLoading && posterListRows.length"
                      color="neutral"
                      variant="soft"
                      size="sm"
                      class="tabular-nums"
                    >
                      {{ posterListRows.length }}
                    </UBadge>
                  </div>

                  <UButton
                    v-if="stagedPosters.length > 0"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    label="Remove all"
                    :disabled="
                      !jobId ||
                      posterUploadRunning ||
                      stagedPosterDeletingPaths.size > 0 ||
                      deleteAllPostersLoading
                    "
                    :loading="deleteAllPostersLoading"
                    @click="deleteAllPostersModalOpen = true"
                  />
                </header>

                <div
                  v-if="posterSelectionExpanding"
                  class="border-default space-y-2 border-b px-4 py-3"
                  role="status"
                >
                  <p class="text-muted text-xs">
                    {{
                      archiveProgress
                        ? `Reading ${archiveProgress.archive}: ${archiveProgress.completed} of ${archiveProgress.total} files`
                        : "Reading selected files..."
                    }}
                  </p>

                  <p
                    v-if="archiveProgress?.fileName"
                    class="text-muted truncate text-xs"
                  >
                    {{ archiveProgress.fileName }}
                  </p>

                  <UProgress
                    :model-value="
                      archiveProgress && archiveProgress.total
                        ? (archiveProgress.completed / archiveProgress.total) *
                          100
                        : null
                    "
                    size="xs"
                  />
                </div>

                <div
                  v-if="posterUploadProgressVisible"
                  class="border-default space-y-1.5 border-b px-4 py-3"
                  aria-live="polite"
                  :aria-busy="posterUploadWorkersRunning"
                >
                  <div
                    class="text-muted flex items-center justify-between gap-2 text-xs"
                  >
                    <span>{{ posterUploadProgressLabel }}</span>

                    <span class="tabular-nums">
                      {{ posterUploadQueueFinished }}/{{
                        posterUploadQueueTotal
                      }}
                      processed
                    </span>
                  </div>

                  <UProgress
                    :model-value="posterUploadOverallPercent"
                    size="xs"
                  />
                </div>

                <ul
                  v-if="posterStorageListLoading"
                  class="divide-default divide-y"
                  aria-busy="true"
                  aria-label="Loading poster files"
                >
                  <li
                    v-for="n in 4"
                    :key="n"
                    class="flex items-center gap-3 px-4 py-2.5"
                  >
                    <USkeleton class="size-8 shrink-0 rounded-md" />

                    <USkeleton class="h-4 flex-1" />
                  </li>
                </ul>

                <div
                  v-else-if="posterListRows.length === 0"
                  class="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-10 text-center"
                >
                  <UIcon
                    name="i-lucide-files"
                    class="text-dimmed mb-2 size-8"
                  />

                  <p class="text-sm font-medium">No posters yet</p>

                  <p class="text-muted text-sm">
                    Files you add will appear here as they upload.
                  </p>
                </div>

                <UiScrollBox
                  v-else
                  class="flex-1"
                  viewport-class="max-h-[420px]"
                >
                  <ul class="divide-default divide-y">
                    <li
                      v-for="row in posterListRows"
                      :key="row.id"
                      class="group/row hover:bg-elevated/50 flex min-h-11 items-center gap-3 px-4 py-2"
                    >
                      <UIcon
                        :name="posterFileIcon(row.fileName)"
                        class="text-muted size-6 shrink-0"
                      />

                      <div class="min-w-0 flex-1">
                        <p class="truncate text-sm" :title="row.fileName">
                          {{ row.fileName }}
                        </p>

                        <p
                          v-if="row.status !== 'stored'"
                          class="text-muted mt-1 text-xs"
                          role="status"
                        >
                          {{
                            row.status === "queued"
                              ? "Waiting to upload"
                              : row.status === "saving"
                                ? "Saving to storage..."
                                : `Uploading ${posterUploadPercents[row.fileName] ?? 0}%`
                          }}
                        </p>

                        <UProgress
                          v-if="
                            row.status === 'uploading' ||
                            row.status === 'saving'
                          "
                          :model-value="
                            row.status === 'saving'
                              ? null
                              : (posterUploadPercents[row.fileName] ?? 0)
                          "
                          size="2xs"
                          class="mt-1.5"
                        />
                      </div>

                      <UBadge
                        v-if="row.status === 'stored'"
                        color="success"
                        variant="subtle"
                        size="xs"
                        >Uploaded</UBadge
                      >

                      <UButton
                        v-if="row.filePath && row.status === 'stored'"
                        color="error"
                        variant="ghost"
                        size="xs"
                        icon="i-lucide-trash-2"
                        :aria-label="`Remove ${row.fileName}`"
                        class="text-error/60 hover:text-error shrink-0 opacity-100 transition focus-visible:opacity-100 sm:opacity-0 sm:group-hover/row:opacity-100"
                        :disabled="
                          !jobId ||
                          posterUploadRunning ||
                          deleteAllPostersLoading
                        "
                        @click="removeStagedPosterByPath(row.filePath)"
                      />
                    </li>
                  </ul>
                </UiScrollBox>
              </section>
            </div>
          </div>

          <BulkPosterSheetMapping
            v-if="featureFlags?.poster_sheet_mapping && jobId"
            ref="posterSheetRef"
            :bulk-job-id="jobId"
            :poster-file-names="posterSheetFileNames"
            :posters-uploading="posterUploadRunning"
          />
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            to="/dashboard"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and continue"
            :loading="
              posterUploadRunning || batchNameSaving || stepTransitionPending
            "
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'conference'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Conference
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <UForm
            ref="conferenceFormRef"
            :schema="conferenceFormSchema"
            :state="conferenceForm"
            class="space-y-4"
            @submit.prevent
          >
            <UFormField
              label="Conference name"
              name="conferenceName"
              description="The full official name, as shown on the conference website."
              required
            >
              <UInput
                v-model="conferenceForm.conferenceName"
                placeholder="e.g., Association for Research in Vision and Ophthalmology Annual Meeting"
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference acronym"
              name="conferenceAcronym"
              description="The abbreviation for the conference, without the year."
            >
              <UInput
                v-model="conferenceForm.conferenceAcronym"
                placeholder="e.g., ARVO"
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference series"
              name="conferenceSeries"
              description="The recurring event without the year, such as ARVO Annual Meeting."
            >
              <UInput
                v-model="conferenceForm.conferenceSeries"
                placeholder="e.g., ARVO Annual Meeting"
                class="w-full"
              />
            </UFormField>

            <UFormField label="Conference year" name="conferenceYear" required>
              <USelect
                v-model="conferenceForm.conferenceYear"
                class="w-full"
                :items="conferenceYearOptions"
                placeholder="Select a year"
              />
            </UFormField>

            <UFormField
              label="Conference dates"
              name="conferenceStartDate"
              description="The first and last day of the conference."
            >
              <DateRangePicker
                v-model="conferenceDateRange"
                label="Conference dates"
                variant="subtle"
                placeholder="Pick a date range"
                :min-value="conferenceYearStart"
                :default-placeholder="conferenceYearStart"
                clearable
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference location"
              name="conferenceLocation"
              description="City, state or region, and country. Use “Online” for a virtual conference."
            >
              <UInput
                v-model="conferenceForm.conferenceLocation"
                placeholder="e.g., Seattle, WA, USA"
                class="w-full"
              />
            </UFormField>

            <UFormField label="Conference website" name="conferenceUri">
              <UInput
                v-model="conferenceForm.conferenceUri"
                type="url"
                placeholder="https://www.arvo.org/annual-meeting"
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference identifier"
              name="conferenceIdentifier"
              description="A persistent ID for the conference itself, such as a DOI or a Wikidata link. Most conferences do not have one, so leave blank if unsure."
            >
              <UInput
                v-model="conferenceForm.conferenceIdentifier"
                placeholder="e.g., https://www.wikidata.org/wiki/Q…"
                class="w-full"
              />
            </UFormField>

            <template v-if="showConferenceIdentifierDetails">
              <UFormField
                label="Conference identifier type"
                name="conferenceIdentifierType"
                description="The kind of ID entered above."
              >
                <USelectMenu
                  v-model="conferenceForm.conferenceIdentifierType"
                  :items="conferenceIdentifierTypeOptions"
                  value-key="value"
                  searchable
                  placeholder="Select identifier type"
                  class="w-full"
                />
              </UFormField>

              <UFormField
                label="Conference schema URI"
                name="conferenceSchemaUri"
                description="The web address of the ID's system, if it has one, such as https://www.wikidata.org."
              >
                <UInput
                  v-model="conferenceForm.conferenceSchemaUri"
                  type="url"
                  placeholder="https://"
                  class="w-full"
                />
              </UFormField>
            </template>
          </UForm>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and continue"
            :loading="stepTransitionPending"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'license'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: License
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>

            <p class="mt-2 text-sm font-medium">
              You need permission from each poster's authors to share it under
              this license.
            </p>

            <p class="text-muted mt-2 text-sm">
              Not sure which license to pick? Compare common licenses at
              <ULink
                to="https://choosealicense.com/"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary font-medium hover:underline"
              >
                choosealicense.com</ULink
              >.
            </p>
          </div>

          <UForm
            ref="licenseFormRef"
            :schema="licenseFormSchema"
            :state="licenseFormState"
            @submit.prevent
          >
            <UFormField
              label="License for all posters"
              name="uniformLicense"
              required
            >
              <USelectMenu
                v-model="licenseFormState.uniformLicense"
                :items="uniformLicenseSelectItems"
                value-key="value"
                searchable
                :search-input="{
                  placeholder: 'Search licenses…',
                  icon: 'i-lucide-search',
                }"
                placeholder="Choose a license…"
                class="w-full"
                :virtualize="true"
              >
                <!-- Opens the license page without selecting the option. -->
                <template #item-trailing="{ item }">
                  <a
                    v-if="typeof item === 'object' && item.url"
                    :href="item.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-muted hover:text-primary ms-auto flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-xs font-medium whitespace-nowrap hover:underline"
                    :aria-label="`View the ${item.label} license (opens in a new tab)`"
                    @click.stop
                    @pointerdown.stop
                    @pointerup.stop
                  >
                    View license
                    <UIcon name="i-lucide-external-link" class="size-3.5" />
                  </a>
                </template>
              </USelectMenu>
            </UFormField>
          </UForm>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and continue"
            :loading="stepTransitionPending"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'submit'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Extract details
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ submitStepIntro }}
            </p>

            <CompletionEmailNotice
              v-if="batchImportFinished && batchExtractionsInProgress"
              class="mt-2"
              what="extraction"
            />
          </div>

          <UAlert
            color="neutral"
            variant="soft"
            icon="i-lucide-shield-check"
            title="Your posters stay private"
            description="Extraction runs on our own server. Your posters are never used to train AI."
          />

          <div
            v-if="
              batchExtractionStatusesLoading ||
              batchImportRunning ||
              (batchImportFinished &&
                !batchExtractionStatusesFetched &&
                batchItems.some((item) => item.extractionJobId))
            "
            class="flex flex-col items-center justify-center gap-3 py-12"
            aria-live="polite"
            aria-busy="true"
            aria-label="Loading"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="text-primary size-10 animate-spin"
            />

            <p v-if="batchImportRunning" class="text-muted text-sm">
              Starting extraction…
            </p>
          </div>

          <div v-else-if="submitStepAwaitingStart" class="space-y-4">
            <UCheckbox
              v-model="extractionAccuracyConfirmed"
              label="AI can make mistakes. I'll review the extracted details before publishing."
            />

            <div class="flex flex-wrap items-center gap-3">
              <UButton
                color="primary"
                icon="i-lucide-sparkles"
                label="Start extraction"
                :disabled="
                  !extractionAccuracyConfirmed ||
                  !canProceedFromReview ||
                  submissionLoading
                "
                :loading="batchImportRunning"
                @click="startExtractionAfterConfirm"
              />

              <span class="text-muted flex items-center gap-1 text-sm">
                <UIcon name="i-lucide-chart-bar" class="size-4 shrink-0" />

                <ULink
                  to="https://docs.posters.science/docs/extraction.html#accuracy"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-primary font-medium hover:underline"
                >
                  Learn more about extraction accuracy
                </ULink>
              </span>
            </div>
          </div>

          <template
            v-else-if="
              batchImportFinished &&
              batchItems.some((item) => item.extractionJobId)
            "
          >
            <div v-if="batchItems.length > 0" class="space-y-2">
              <div class="flex items-center justify-between text-sm">
                <span class="text-muted">{{ overallProgressLabel }}</span>

                <span class="font-medium">{{ overallProgress }}%</span>
              </div>

              <UProgress :model-value="overallProgress" size="sm" />
            </div>

            <div
              v-if="batchQueuedCount > 0"
              class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-100 p-3 dark:border-gray-800"
            >
              <p class="text-muted text-sm">
                You can pause extraction at any time and resume it later.
              </p>

              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-pause"
                label="Pause extraction"
                :loading="stopExtractionLoading"
                @click="pauseBatchExtraction"
              />
            </div>

            <div
              v-else-if="batchStoppedCount > 0"
              class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-100 p-3 dark:border-gray-800"
            >
              <p class="text-muted text-sm">
                {{
                  batchStoppedCount === 1
                    ? "Extraction is paused for 1 poster."
                    : `Extraction is paused for ${batchStoppedCount} posters.`
                }}
              </p>

              <UButton
                size="sm"
                color="primary"
                icon="i-lucide-play"
                label="Resume extraction"
                :loading="resumeExtractionLoading"
                @click="resumeBatchExtraction"
              />
            </div>

            <div
              v-if="
                batchInProgressItems.length > 0 || batchFailedItems.length > 0
              "
              class="flex flex-col gap-4 lg:flex-row lg:items-start"
            >
              <div
                v-if="batchInProgressItems.length > 0"
                class="flex min-w-0 flex-1 flex-col gap-2"
              >
                <h4 class="text-sm font-semibold">Extraction progress</h4>

                <div
                  class="border-default max-h-[1000px] overflow-auto rounded-lg border"
                >
                  <UTable
                    :data="batchInProgressItems"
                    :columns="batchProgressColumns"
                  >
                    <template #batchProgressRow-header>
                      <div
                        class="flex w-full items-center justify-between gap-4 pe-1"
                      >
                        <span>Poster file</span>

                        <span class="text-muted font-medium">Progress</span>
                      </div>
                    </template>

                    <template #batchProgressRow-cell="{ row }">
                      <div
                        class="flex w-full items-center justify-between gap-4"
                      >
                        <span
                          class="line-clamp-2 min-w-0 flex-1 text-left text-sm font-medium"
                          :title="row.original.fileName"
                        >
                          {{ row.original.fileName }}
                        </span>

                        <UBadge
                          class="shrink-0"
                          :color="batchStatusColor(row.original.status)"
                          :variant="batchStatusVariant(row.original.status)"
                          size="md"
                          :icon="batchStatusIcon(row.original.status)"
                        >
                          {{ batchStatusLabel(row.original.status) }}
                        </UBadge>
                      </div>
                    </template>
                  </UTable>
                </div>
              </div>

              <div
                v-if="batchFailedItems.length > 0"
                class="flex min-w-0 flex-1 flex-col gap-2"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h4 class="text-sm font-semibold">
                    Failed extractions ({{ batchFailedItems.length }})
                  </h4>

                  <UButton
                    size="sm"
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-rotate-ccw"
                    label="Retry all failed"
                    :disabled="
                      !batchFailedItems.some((item) => item.extractionJobId)
                    "
                    :loading="batchRetryingAnyFailed"
                    @click="retryAllFailedBatchExtractions"
                  />
                </div>

                <div
                  class="border-default max-h-[1000px] overflow-auto rounded-lg border"
                >
                  <UTable
                    :data="batchFailedItems"
                    :columns="batchFailedColumns"
                  >
                    <template #fileName-cell="{ row }">
                      <span
                        class="line-clamp-2 max-w-md text-sm font-medium"
                        :title="row.original.fileName"
                      >
                        {{ row.original.fileName }}
                      </span>
                    </template>

                    <template #batchError-cell="{ row }">
                      <p
                        class="text-muted text-xs whitespace-pre-wrap"
                        :title="row.original.error ?? undefined"
                      >
                        {{
                          row.original.error?.trim() ||
                          "Extraction failed with no error message."
                        }}
                      </p>
                    </template>

                    <template #batchFailedActions-cell="{ row }">
                      <UButton
                        v-if="row.original.extractionJobId"
                        size="xs"
                        color="neutral"
                        variant="outline"
                        icon="i-lucide-rotate-ccw"
                        label="Retry"
                        :loading="isBatchExtractionRetrying(row.original)"
                        @click="retryBatchExtraction(row.original)"
                      />
                    </template>
                  </UTable>
                </div>
              </div>
            </div>
          </template>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            :disabled="batchImportRunning"
            @click="backStep()"
          />

          <UButton
            v-if="batchImportFinished && !submitStepAwaitingStart"
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            :label="submitStepContinueLabel"
            :disabled="
              batchImportRunning ||
              continueToReviewSaving ||
              batchExtractionsInProgress ||
              !orcidLookupDone
            "
            :loading="batchImportRunning || continueToReviewSaving"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'review'">
        <div class="space-y-4">
          <div>
            <h3 id="bulk-workbook-heading" class="text-base font-semibold">
              Step {{ currentStepNumber }}: Review posters
            </h3>
          </div>

          <div class="space-y-4" aria-labelledby="bulk-workbook-heading">
            <BulkImportSpreadsheetStep
              ref="metadataGridStepRef"
              :bulk-job-id="jobId"
              :completed-poster-count="batchCompletedCount"
              @imported="onMetadataWorkbookImported"
              @poster-removed="onMetadataPosterRemoved"
            />
          </div>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <!-- Save draft and Discard live in the spreadsheet's own toolbar. -->
          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and continue"
            :loading="stepTransitionPending"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'preview'">
        <div class="space-y-4">
          <div>
            <h3
              id="bulk-poster-previews-heading"
              class="text-base font-semibold"
            >
              Step {{ currentStepNumber }}: Final check
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <BulkImportMetadataReview
            ref="metadataReviewRef"
            aria-labelledby="bulk-poster-previews-heading"
            :items="batchItems"
            :bulk-import-job-id="jobId"
            :metadata-refresh-key="metadataRefreshKey"
            :retrying-job-ids="batchRetryingJobIds"
            @retry="retryBatchExtraction"
            @validation-change="onBulkMetadataValidationChange"
          />
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and continue"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'publish'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Publish
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <BulkImportPublishStep
            :items="batchItems"
            :bulk-job-id="jobId"
            :uniform-license="uniformLicense"
          />
        </div>

        <div
          class="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />
        </div>
      </template>
    </div>
  </UCard>

  <UModal
    v-model:open="discardFailedConfirmOpen"
    title="Remove failed posters?"
    class="max-w-md"
  >
    <template #body>
      <p class="text-sm">
        <template v-if="batchFailedCount === 1">
          One poster could not be extracted. Continuing will permanently remove
          it from this batch, including its stored file and draft record.
        </template>

        <template v-else>
          {{ batchFailedCount }} posters could not be extracted. Continuing will
          permanently remove them from this batch, including their stored files
          and draft records.
        </template>
      </p>

      <ul
        class="border-default divide-default mt-4 max-h-48 divide-y overflow-y-auto rounded-md border text-sm"
      >
        <li v-for="item in batchFailedItems" :key="item.id" class="px-3 py-2">
          <span class="font-medium">{{ item.fileName }}</span>

          <p
            v-if="item.error"
            class="text-muted mt-0.5 text-xs"
            :title="item.error"
          >
            {{ item.error }}
          </p>
        </li>
      </ul>

      <p class="text-muted mt-3 text-sm">
        To try again instead, cancel and click the Retry all failed button.
      </p>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        label="Cancel"
        :disabled="continueToReviewSaving"
        @click="discardFailedConfirmOpen = false"
      />

      <UButton
        color="warning"
        label="Remove and continue"
        :loading="continueToReviewSaving"
        @click="discardFailedAndContinue"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="deleteAllPostersModalOpen"
    title="Delete all posters?"
    description="This removes every poster file from this batch."
    class="max-w-md"
  >
    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        label="Cancel"
        :disabled="deleteAllPostersLoading"
        @click="deleteAllPostersModalOpen = false"
      />

      <UButton
        color="error"
        label="Delete all"
        :loading="deleteAllPostersLoading"
        @click="removeAllStagedPosters"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="duplicateReplaceModalOpen"
    :dismissible="false"
    title="File names already in this batch"
    class="max-w-lg"
  >
    <template #body>
      <p class="text-muted text-sm">
        {{
          duplicateReplaceNames.length === 1
            ? "1 poster file matches a name already in this batch."
            : `${duplicateReplaceNames.length} poster files match names already in this batch.`
        }}
        Choose once for all of them. Other files in your selection will still
        upload.
      </p>

      <ul
        class="border-default divide-default mt-3 max-h-60 divide-y overflow-y-auto rounded-md border text-sm"
      >
        <li
          v-for="name in duplicateReplaceNames"
          :key="name"
          class="truncate px-3 py-2"
          :title="name"
        >
          {{ name }}
        </li>
      </ul>

      <p class="text-muted mt-3 text-sm">
        Replace all removes the saved copies and uploads your new files. Keep
        existing skips uploading these names only.
      </p>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        label="Cancel upload"
        @click="resolveDuplicateReplace('cancel')"
      />

      <UButton
        color="neutral"
        variant="soft"
        :label="
          duplicateReplaceNames.length === 1
            ? 'Keep existing'
            : 'Keep all existing'
        "
        @click="resolveDuplicateReplace('skip')"
      />

      <UButton
        color="primary"
        :label="duplicateReplaceNames.length === 1 ? 'Replace' : 'Replace all'"
        @click="resolveDuplicateReplace('replace')"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="previewValidationModalOpen"
    title="Some posters need fixes"
    class="max-w-xl"
  >
    <template #body>
      <p class="text-muted text-sm">
        Fill in the required fields for each poster below before publishing.
      </p>

      <p class="text-muted mt-3 mb-2 text-xs">
        {{
          previewValidationGroups.length || bulkMetadataValidation.invalidCount
        }}
        poster{{
          (previewValidationGroups.length ||
            bulkMetadataValidation.invalidCount) === 1
            ? ""
            : "s"
        }}
        with issues
      </p>

      <div
        class="border-default max-h-[min(24rem,55vh)] overflow-y-auto overscroll-y-contain rounded-md border p-3"
        tabindex="0"
        role="region"
        aria-label="Posters with missing fields"
      >
        <section
          v-for="group in previewValidationGroups"
          :key="group.posterId"
          class="border-default not-last:mb-3 not-last:border-b not-last:pb-3"
        >
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <h4 class="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <span class="truncate">{{ group.fileName }}</span>

              <UBadge
                color="error"
                variant="subtle"
                size="sm"
                :label="String(group.issues.length)"
              />
            </h4>

            <UButton
              size="xs"
              color="primary"
              variant="soft"
              trailing-icon="i-lucide-arrow-right"
              label="Edit poster"
              :to="group.editPath"
              class="shrink-0"
            />
          </div>

          <ul class="list-disc space-y-1 pl-4 text-sm">
            <li v-for="(issue, index) in group.issues" :key="index">
              {{ issue }}
            </li>
          </ul>
        </section>

        <p v-if="previewValidationGroups.length === 0" class="text-sm">
          {{
            bulkMetadataValidation.invalidCount === 1
              ? "One poster still needs required fields."
              : `${bulkMetadataValidation.invalidCount} posters still need required fields.`
          }}
        </p>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end">
        <UButton
          color="neutral"
          variant="outline"
          label="Close"
          @click="previewValidationModalOpen = false"
        />
      </div>
    </template>
  </UModal>
</template>
